import { useEffect, useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { EditorView } from "@codemirror/view";
import { LivePreviewEditor } from "./components/LivePreviewEditor";
import { SourceEditor } from "./components/SourceEditor";
import { SearchBar } from "./components/SearchBar";
import { ErrorBanner } from "./components/ErrorBanner";
import { ReloadBanner } from "./components/ReloadBanner";
import { OutlinePanel } from "./components/OutlinePanel";
import { PanelToggle } from "./components/PanelToggle";
import { ShortcutCheatsheet } from "./components/ShortcutCheatsheet";
import { S3OpenDialog } from "./components/S3OpenDialog";
import { Sidebar } from "./components/Sidebar";
import { useAutoSave } from "./hooks/useAutoSave";
import { useDocumentLifecycle } from "./hooks/useDocumentLifecycle";
import { useFile } from "./hooks/useFile";
import { useFilesPanel } from "./hooks/useFilesPanel";
import { useFileTree } from "./hooks/useFileTree";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useLatestRef } from "./hooks/useLatestRef";
import { useMenuEvents } from "./hooks/useMenuEvents";
import { useOutlineFit } from "./hooks/useOutlineFit";
import { usePrefToggle } from "./hooks/usePrefToggle";
import { useSearch } from "./hooks/useSearch";
import { useToc } from "./hooks/useToc";
import { useWheelForward } from "./hooks/useWheelForward";
import { useWindowClose } from "./hooks/useWindowClose";
import { useWindowTitle } from "./hooks/useWindowTitle";
import { autoSavePref, outlineOpenPref } from "./utils/prefs";
import { promptUnsavedChanges } from "./utils/unsavedChanges";
import { fileNameFromPath, isS3Uri, parentDirFromPath } from "./utils/path";
import type { ShortcutHandlers } from "./utils/shortcuts";
import { captureEditorPosition } from "./utils/editorPosition";
import type { EditorPosition } from "./utils/editorPosition";

/** Mirror the persisted auto-save preference into the native menu checkbox. */
function pushAutoSaveMenuState() {
  void invoke("sync_auto_save_menu", { enabled: autoSavePref.load() });
}

function App() {
  // The live CodeMirror view, filled in by the mounted editor. Read it per
  // action through getView: toggling source mode destroys one view and
  // builds the other.
  const viewRef = useRef<EditorView | null>(null);
  const getView = useCallback(() => viewRef.current, []);
  const {
    content,
    path,
    docVersion,
    isModified,
    error,
    openFile,
    reloadFile,
    markModified,
    clearError,
    saveFile,
    saveNewFile,
  } = useFile();

  const [showCheatsheet, setShowCheatsheet] = useState(false);
  const [showS3Open, setShowS3Open] = useState(false);
  // S3 documents can't be saved yet (#181); Save As makes an editable local copy.
  const readOnly = isS3Uri(path);
  // Files on the left and the outline in the right margin open and close
  // independently (#156), starting the way the last window left them.
  // Neither narrows or moves the text column (#164): each floats over the
  // text where the window has no room for it beside the column.
  const {
    mode: filesMode,
    toggle: toggleFiles,
    closeFloating: closeFloatingFiles,
  } = useFilesPanel();
  // Held here, above the panel, which unmounts whenever Files closes (#185)
  const fileTree = useFileTree(path, filesMode !== "closed");
  const [outlineOpen, handleToggleOutline] = usePrefToggle(outlineOpenPref);
  const [sourceMode, setSourceMode] = useState(false);
  // Document and cursor/scroll position carried atomically from the outgoing
  // editor to its replacement on a mode toggle — one object so a position can
  // never pair with a document it wasn't captured from. The mounting editor
  // applies it, not an App effect: StrictMode's dev remount rebuilds the view
  // after parent effects have run, which would silently discard the restore.
  // Stamped with the docVersion it was captured under and ignored in render
  // once the shell has replaced the document (an open or reload keeps source
  // mode, so the editor stays mounted and swaps its own buffer); the next
  // toggle overwrites it.
  const [editorHandoff, setEditorHandoff] = useState<{
    markdown: string;
    position: EditorPosition;
    docVersion: number;
  } | null>(null);
  const handoff = editorHandoff?.docVersion === docVersion ? editorHandoff : null;
  const isModifiedRef = useLatestRef(isModified);
  const pathRef = useLatestRef(path);

  const {
    headings,
    activeIndex,
    navigateToHeading,
    notifyDocChanged,
    handleViewReady: tocViewReady,
    viewEpoch,
  } = useToc({
    getView,
    enabled: outlineOpen,
  });
  const listWidth = useOutlineFit({ getView, enabled: outlineOpen, viewEpoch });
  const getScroller = useCallback(() => getView()?.scrollDOM ?? null, [getView]);
  const overlaysRef = useRef<HTMLDivElement>(null);
  useWheelForward(overlaysRef, getScroller);

  const handleSaveAs = useCallback(
    async (markdown?: string): Promise<boolean> => {
      const md = markdown ?? getView()?.state.doc.toString();
      if (md === undefined) return false;

      const current = pathRef.current;
      const selected = await save({
        // Start in the document's folder with its name filled in (#134); an
        // S3 document has no local folder, so just its name.
        defaultPath: isS3Uri(current) ? fileNameFromPath(current) : (current ?? undefined),
        filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
      });
      if (!selected) return false;
      return saveNewFile(selected, md);
    },
    [getView, pathRef, saveNewFile]
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    const markdown = getView()?.state.doc.toString();
    if (markdown === undefined) {
      console.warn("Save skipped: editor not ready");
      return false;
    }

    if (!path) {
      return handleSaveAs(markdown);
    }
    // Nothing to write: a read-only document is never modified.
    if (readOnly) return true;

    return saveFile(markdown);
  }, [getView, path, readOnly, saveFile, handleSaveAs]);

  const { notifyChange, shouldAutoSave } = useAutoSave({
    hasPath: path !== null,
    isModified,
    onSave: handleSave,
  });

  const handleChange = useCallback(() => {
    markModified();
    notifyDocChanged();
    notifyChange();
  }, [markModified, notifyDocChanged, notifyChange]);

  const handleNewWindow = useCallback(async () => {
    await invoke("create_window");
  }, []);

  /** Open a document picked in a dialog: here when this window is blank, else in a new one. */
  const openPicked = useCallback(
    async (selected: string) => {
      if (!pathRef.current) {
        openFile(selected);
      } else {
        await invoke("create_window", { path: selected });
      }
    },
    [openFile, pathRef]
  );

  const handleOpen = useCallback(async () => {
    const current = pathRef.current;
    const selected = await open({
      // Start in the document's folder (#134); untitled (or an S3 document)
      // keeps the system default.
      defaultPath: (!isS3Uri(current) && parentDirFromPath(current ?? "")) || undefined,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (!selected) return;
    await openPicked(selected);
  }, [openPicked, pathRef]);

  const handleS3Pick = useCallback(
    (selected: string) => {
      setShowS3Open(false);
      void openPicked(selected);
    },
    [openPicked]
  );

  const handleOpenInPlace = useCallback(
    async (nextPath: string) => {
      if (nextPath === pathRef.current) return;

      const focused = await invoke<boolean>("focus_existing_window", {
        path: nextPath,
      });
      if (focused) return;

      if (isModifiedRef.current) {
        const choice = await promptUnsavedChanges();
        if (choice === "cancel") return;
        if (choice === "save" && !(await handleSave())) return;
      }

      await openFile(nextPath);
    },
    [handleSave, isModifiedRef, openFile, pathRef]
  );

  // A floating Files closes once it has done its job
  const handleFloatingFileSelect = useCallback(
    (nextPath: string) => {
      closeFloatingFiles();
      void handleOpenInPlace(nextPath);
    },
    [closeFloatingFiles, handleOpenInPlace]
  );

  const handleToggleSourceMode = useCallback(() => {
    const view = getView();
    if (view) {
      setEditorHandoff({
        markdown: view.state.doc.toString(),
        position: captureEditorPosition(view),
        docVersion,
      });
    }
    setSourceMode((prev) => !prev);
  }, [getView, docVersion]);

  const {
    isSearchOpen,
    initialShowReplace,
    searchInfo,
    query,
    focusKey,
    openSearch,
    openReplace,
    closeSearch,
    handleQueryChange,
    handleNext,
    handlePrev,
    handleToggleCaseSensitive,
    handleReplace,
    handleReplaceAll,
    handleViewReady: searchViewReady,
  } = useSearch({ getView });

  const Editor = sourceMode ? SourceEditor : LivePreviewEditor;

  // The editor's state started over; see EditorProps.onViewReady.
  const handleViewReady = useCallback(() => {
    searchViewReady();
    tocViewReady();
  }, [searchViewReady, tocViewReady]);

  // One handler per registry shortcut; keyboard chords and menu items
  // dispatch through the same map (ui/utils/shortcuts.ts).
  const shortcutHandlers: ShortcutHandlers = {
    "new-window": handleNewWindow,
    quit: () => void invoke("quit_app"),
    open: handleOpen,
    "open-s3": () => setShowS3Open(true),
    save: handleSave,
    "save-as": handleSaveAs,
    find: openSearch,
    replace: openReplace,
    "find-next": handleNext,
    "find-prev": handlePrev,
    "toggle-source-mode": handleToggleSourceMode,
    "toggle-files": toggleFiles,
    "toggle-outline": handleToggleOutline,
    // Menu-only checkbox; the pref is read fresh wherever it's consulted, so
    // no React state — just persist and mirror into the native menu.
    "toggle-auto-save": () => {
      autoSavePref.store(!autoSavePref.load());
      pushAutoSaveMenuState();
    },
    // Menu-only, so it opens; Escape, the close button or the backdrop close.
    "keyboard-shortcuts": () => setShowCheatsheet(true),
  };

  useKeyboardShortcuts(shortcutHandlers);
  useMenuEvents(shortcutHandlers);

  useWindowClose({
    isModified,
    onSave: handleSave,
    // With auto-save active, closing is itself the "save now" signal — the
    // prompt would ask about changes auto-save was about to write anyway.
    shouldAutoSave,
  });

  // The checkbox lives in native code and defaults to checked; align it with
  // the persisted preference once per window load (idempotent across windows).
  useEffect(() => {
    pushAutoSaveMenuState();
  }, []);

  const { showReloadBanner, reload, dismissReloadBanner } = useDocumentLifecycle({
    isModified,
    docVersion,
    openFile,
    reloadFile,
  });

  useWindowTitle(path, isModified, readOnly);

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <ErrorBanner message={error} onDismiss={clearError} />
      <ReloadBanner visible={showReloadBanner} onReload={reload} onDismiss={dismissReloadBanner} />
      {showCheatsheet && <ShortcutCheatsheet onClose={() => setShowCheatsheet(false)} />}
      {showS3Open && <S3OpenDialog onOpen={handleS3Pick} onClose={() => setShowS3Open(false)} />}
      <div style={{ flex: 1, display: "flex", overflow: "hidden", position: "relative" }}>
        <PanelToggle shortcut="toggle-files" open={filesMode !== "closed"} onToggle={toggleFiles} />
        {filesMode !== "closed" && (
          <Sidebar
            currentPath={path}
            tree={fileTree}
            onFileSelect={filesMode === "floating" ? handleFloatingFileSelect : handleOpenInPlace}
            onDismiss={filesMode === "floating" ? closeFloatingFiles : undefined}
          />
        )}
        <div className="editor-area">
          {isSearchOpen && (
            <SearchBar
              matchCount={searchInfo.matchCount}
              activeIndex={searchInfo.activeIndex}
              caseSensitive={searchInfo.caseSensitive}
              initialShowReplace={initialShowReplace}
              query={query}
              focusKey={focusKey}
              onQueryChange={handleQueryChange}
              onNext={handleNext}
              onPrev={handlePrev}
              onToggleCaseSensitive={handleToggleCaseSensitive}
              onReplace={handleReplace}
              onReplaceAll={handleReplaceAll}
              onClose={closeSearch}
            />
          )}
          <div className="editor-pane">
            {/* A different component type remounts: toggling source mode builds a new view. */}
            <Editor
              viewRef={viewRef}
              defaultValue={handoff?.markdown ?? content}
              docVersion={docVersion}
              onChange={handleChange}
              readOnly={readOnly}
              onViewReady={handleViewReady}
              restorePosition={handoff?.position ?? null}
            />
          </div>
          {/* What sits over the text, for useWheelForward's listener (#167).
              A plain block, of no height, so what it holds must be
              positioned. Not an absolute layer, which would make the
              document's own wheels wait on the listener, nor display:
              contents, whose children Chromium leaves out of it. */}
          <div className="editor-overlays" ref={overlaysRef}>
            {outlineOpen && listWidth !== undefined && (
              <OutlinePanel
                headings={headings}
                activeIndex={activeIndex}
                onHeadingSelect={navigateToHeading}
                listWidth={listWidth}
              />
            )}
            <PanelToggle
              shortcut="toggle-outline"
              open={outlineOpen}
              onToggle={handleToggleOutline}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
