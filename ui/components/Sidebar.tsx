import { memo, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useDismiss } from "../hooks/useDismiss";
import type { FileTree as FileTreeModel } from "../hooks/useFileTree";
import { fileNameFromPath, parentFolderName } from "../utils/path";
import { FileTree } from "./FileTree";

interface SidebarProps {
  currentPath: string | null;
  /** The tree of folders, from `useFileTree`: it outlasts the panel. */
  tree: FileTreeModel;
  onFileSelect: (path: string) => void;
  /**
   * Floating over the text, where the window can't hold it beside the column
   * (#164): Escape or a press elsewhere calls this to close it.
   */
  onDismiss?: () => void;
}

/** A press on the Files button isn't elsewhere: the button closes Files itself. */
const FILES_TOGGLE = ".panel-toggle.left";

/** A button beside the tree's heading. */
function HeadButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button className="icon-btn sidebar-action" aria-label={label} title={label} onClick={onClick}>
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  );
}

/**
 * The Files panel, on the left: the tree of folders around the open file
 * (#185), and the recent files. Docked beside the text, or floating over it
 * with onDismiss (#164). Mounted only while open; the tree is `useFileTree`'s,
 * held above it, so closing Files loses none of it. Memo: open beside the
 * outline, it would otherwise re-render on every scroll-spy and heading
 * update App takes.
 */
export const Sidebar = memo(function Sidebar({
  currentPath,
  tree,
  onFileSelect,
  onDismiss,
}: SidebarProps) {
  const ref = useRef<HTMLElement>(null);
  const floating = onDismiss !== undefined;
  useDismiss(ref, floating, () => onDismiss?.(), FILES_TOGGLE);
  const headingId = useId();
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
            {/* Named from the document's path until its folder lists, and when it can't */}
            <h2 id={headingId} className="sidebar-section-title" title={tree.root ?? undefined}>
              {tree.rootName ?? parentFolderName(currentPath)}
            </h2>
            {tree.canGoUp && (
              <HeadButton label="Show the folder above" onClick={tree.up}>
                <path d="M8 13V3.5M4 7.5l4-4 4 4" />
              </HeadButton>
            )}
            {tree.root !== null && (
              <>
                <HeadButton label="Show the open file" onClick={tree.reveal}>
                  <circle cx="8" cy="8" r="5.25" />
                  <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
                </HeadButton>
                <HeadButton label="Refresh" onClick={tree.refresh}>
                  <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M12.25 1.5v3h-3" />
                </HeadButton>
              </>
            )}
          </div>
          <FileTree
            labelledBy={headingId}
            rows={tree.rows}
            activePath={currentPath}
            reveals={tree.reveals}
            scrollerRef={ref}
            onToggle={tree.toggle}
            onFile={onFileSelect}
          />
          {tree.error && (
            <div className="sidebar-error" role="alert">
              {tree.error}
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
