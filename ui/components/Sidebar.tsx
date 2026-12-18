import { memo, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useDismiss } from "../hooks/useDismiss";
import { useFolderBrowser } from "../hooks/useFolderBrowser";
import { fileNameFromPath, parentFolderName } from "../utils/path";
import { FolderList } from "./FolderList";

interface SidebarProps {
  currentPath: string | null;
  onFileSelect: (path: string) => void;
  /**
   * Floating over the text, where the window can't hold it beside the column
   * (#164): Escape or a press elsewhere calls this to close it.
   */
  onDismiss?: () => void;
}

/** A press on the Files button isn't elsewhere: the button closes Files itself. */
const FILES_TOGGLE = ".panel-toggle.left";

/**
 * The Files panel, on the left: a folder to browse, starting at the open
 * file's (#183), and the recent files. Docked beside the text, or floating
 * over it with onDismiss (#164). Mounted only while open, so the directory
 * scan (and its window-focus refetches) runs only then, and each time the
 * panel appears it starts over at the open file's folder. Memo: open beside
 * the outline, it would otherwise re-render on every scroll-spy and heading
 * update App takes.
 */
export const Sidebar = memo(function Sidebar({
  currentPath,
  onFileSelect,
  onDismiss,
}: SidebarProps) {
  const ref = useRef<HTMLElement>(null);
  const floating = onDismiss !== undefined;
  useDismiss(ref, floating, () => onDismiss?.(), FILES_TOGGLE);
  const { listing, docFolder, error, navigate } = useFolderBrowser(currentPath);
  // Set once browsing has left the open file's folder, where its highlight is
  const backTo = listing && docFolder && listing.location !== docFolder ? docFolder : null;
  const up = listing?.parent;
  const [recents, setRecents] = useState<string[]>([]);

  const refreshRecents = useCallback(() => {
    invoke<string[]>("get_recent_files")
      .then((files) => setRecents(files ?? []))
      .catch(() => setRecents([]));
  }, []);

  useEffect(() => {
    refreshRecents();
    // The event payload carries the already-pruned list, so no follow-up
    // get_recent_files round-trip is needed.
    const unlisten = listen<string[]>("recents-changed", (event) => {
      setRecents(event.payload ?? []);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [refreshRecents]);

  const visibleRecents = recents.filter((p) => p !== currentPath);

  return (
    <aside ref={ref} className={floating ? "sidebar floating" : "sidebar"} aria-label="Files">
      {currentPath && (
        <section className="sidebar-section">
          <div className="sidebar-section-head">
            <h2 className="sidebar-section-title" title={listing?.location}>
              {listing?.name ?? parentFolderName(currentPath)}
            </h2>
            {backTo && (
              <button
                className="icon-btn sidebar-back"
                aria-label="Show the open file’s folder"
                title="Show the open file’s folder"
                onClick={() => navigate(backTo)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="8" r="5.25" />
                  <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
                </svg>
              </button>
            )}
          </div>
          <FolderList
            entries={listing}
            onUp={up ? () => navigate(up) : undefined}
            onFolder={navigate}
            onFile={onFileSelect}
            activePath={currentPath}
          />
          {error && (
            <div className="sidebar-error" role="alert">
              {error}
            </div>
          )}
        </section>
      )}
      <section className="sidebar-section">
        <h2 className="sidebar-section-title">Recent</h2>
        {visibleRecents.length === 0 ? (
          <div className="sidebar-empty">No recent files</div>
        ) : (
          visibleRecents.map((recentPath) => (
            <button
              key={recentPath}
              className="sidebar-item"
              title={recentPath}
              onClick={() => onFileSelect(recentPath)}
            >
              {fileNameFromPath(recentPath)}
            </button>
          ))
        )}
      </section>
    </aside>
  );
});
