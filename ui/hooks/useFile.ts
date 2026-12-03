import { useState, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

/** Runs tasks one at a time, in the order they were queued. */
function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => {}); // a failure must not stall the tasks behind it
    return run;
  };
}

interface FileState {
  path: string | null;
  content: string;
  /**
   * Bumped only when the shell replaces the document (open/reload), never on
   * save. Editors reset on a version change; comparing content strings would
   * misread a save echo as a new document when keystrokes land while the
   * write is in flight.
   */
  docVersion: number;
  isModified: boolean;
  error: string | null;
}

const EMPTY_STATE: FileState = {
  path: null,
  content: "",
  docVersion: 0,
  isModified: false,
  error: null,
};

export function useFile() {
  const [fileState, setFileState] = useState<FileState>(EMPTY_STATE);
  // The document's path and version as of the last finished command; queued
  // commands read them when they run, not when they were issued.
  const pathRef = useRef<string | null>(null);
  const docVersionRef = useRef(0);
  // Counts every edit; a save only clears isModified when no edit landed
  // after it captured the document.
  const changeGenRef = useRef(0);
  // The window's document commands run whole, one at a time, in the order
  // issued. The backend runs them on a thread pool (#119), so a Cmd+S during
  // an in-flight auto-save could otherwise land first and then be overwritten
  // with the older text, and two opens could finish in either order.
  const queueRef = useRef(serialQueue());

  const clearError = useCallback(() => {
    setFileState((prev) => ({ ...prev, error: null }));
  }, []);

  /** Open the document at the path `target` names when the command runs. */
  const openDocument = useCallback(
    (target: () => string | null, recordRecent: boolean) =>
      queueRef.current(async () => {
        const path = target();
        if (!path) return;
        try {
          // One command reads, watches, and updates backend window state
          // atomically — a partial failure leaves the previous document intact.
          const content = await invoke<string>("open_document", { path, recordRecent });
          pathRef.current = path;
          const docVersion = ++docVersionRef.current;
          setFileState({ path, content, docVersion, isModified: false, error: null });
        } catch (e) {
          setFileState((prev) => ({ ...prev, error: `Failed to open file: ${e}` }));
        }
      }),
    []
  );

  const openFile = useCallback((path: string) => openDocument(() => path, true), [openDocument]);

  // Re-reads the open file (external change) wherever it lives by then, so a
  // change noticed during a Save As reloads the new path. Not a user open,
  // so it must not touch the recents list.
  const reloadFile = useCallback(() => openDocument(() => pathRef.current, false), [openDocument]);

  /**
   * Write `content` to the document's path when the write runs, or to
   * `saveAsPath` (Save As, which moves the document there; docVersion stays,
   * so editors keep their buffer, selection, and undo history). Resolves
   * false when nothing was written.
   */
  const writeDocument = useCallback((content: string, saveAsPath?: string) => {
    const gen = changeGenRef.current;
    const version = docVersionRef.current;
    return queueRef.current(async () => {
      // Replaced while queued: the text belongs to a document that is gone.
      if (docVersionRef.current !== version) return false;
      const path = saveAsPath ?? pathRef.current;
      if (!path) return false;
      try {
        await invoke(saveAsPath ? "write_new_file" : "write_file", { path, content });
      } catch (e) {
        setFileState((prev) => ({ ...prev, error: `Failed to save file: ${e}` }));
        return false;
      }
      pathRef.current = path;
      setFileState((prev) => ({
        ...prev,
        path,
        // Editors ignore this echo (they reset on docVersion only); it keeps
        // `content` — the document an editor mounts with when it has no
        // handoff — no staler than the last save.
        content,
        // A keystroke that landed while the write was in flight is not on
        // disk; only a save no edit outran may mark the document clean.
        isModified: changeGenRef.current !== gen,
        error: null,
      }));
      return true;
    });
  }, []);

  const saveFile = useCallback((content: string) => writeDocument(content), [writeDocument]);
  const saveNewFile = useCallback(
    (path: string, content: string) => writeDocument(content, path),
    [writeDocument]
  );

  const markModified = useCallback(() => {
    changeGenRef.current++;
    setFileState((prev) => {
      if (prev.isModified) return prev;
      return { ...prev, isModified: true };
    });
  }, []);

  return {
    ...fileState,
    openFile,
    reloadFile,
    saveFile,
    saveNewFile,
    markModified,
    clearError,
  };
}
