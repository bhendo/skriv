import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  EMPTY_TREE,
  folderHolding,
  foldersToList,
  treeReducer,
  visibleRows,
  type TreeAction,
  type TreeRow,
} from "../files/tree";
import type { FolderListing } from "../types/folder";

export interface FileTree {
  /** The location of the folder the tree hangs from; null while there is no tree. */
  root: string | null;
  /** What to call the root, once it has listed. */
  rootName: string | null;
  /** Whether there is a folder above the root to move it to. */
  canGoUp: boolean;
  rows: TreeRow[];
  /** Why the tree couldn't be placed or moved: the document's folder, or the one above the root, didn't list. */
  error: string | null;
  /** Goes up each time the tree moves to show the open document. */
  reveals: number;
  /** Open a folder, listing it, or close it. */
  toggle: (location: string) => void;
  /** Move the root to the folder above it, once that has listed. */
  up: () => void;
  /** Show the open document: open the folders down to it, or root the tree at its folder. */
  reveal: () => void;
  /** List every folder in view again. */
  refresh: () => void;
}

/**
 * The Files tree for a window's document (#185): the state in
 * `ui/files/tree.ts`, and the listing that fills it. Called above the panel,
 * which unmounts whenever Files closes, so the root and the open folders
 * outlast it; it lists only while `active`, which is while Files shows.
 *
 * The document's folder places the tree on every document change. It is
 * asked for only when the tree doesn't already hold it: a file opened from
 * the tree costs no request.
 *
 * One rule lists everything else (`foldersToList`): a folder in view that
 * hasn't been asked for, or that is stale. Opening a folder makes it stale,
 * and so does Refresh. There is no directory watcher, so the local folders
 * in view go stale when the window regains focus and when Files opens. S3
 * folders don't: each costs up to ten requests.
 */
export function useFileTree(currentPath: string | null, active: boolean): FileTree {
  const [state, dispatch] = useReducer(treeReducer, EMPTY_TREE);
  // Only the latest document's folder places the tree
  const anchors = useRef(0);

  const anchor = useEffectEvent((path: string) => {
    const anchoring = ++anchors.current;
    const held = folderHolding(state, path);
    if (held) return dispatch({ type: "held", listing: held });
    const settle = (action: TreeAction) => {
      if (anchoring === anchors.current) dispatch(action);
    };
    invoke<FolderListing | null>("list_document_folder", { path }).then(
      // null from a backend that doesn't answer (a bare test mock)
      (listing) =>
        settle(listing ? { type: "anchored", listing } : { type: "unanchored", error: null }),
      (e) => settle({ type: "unanchored", error: String(e) })
    );
  });

  useEffect(() => {
    if (active && currentPath) anchor(currentPath);
  }, [active, currentPath]);

  useEffect(() => {
    if (!active) return;
    // A folder being listed is neither unlisted nor idle, so each is asked
    // for once however often this runs
    for (const location of foldersToList(state)) {
      dispatch({ type: "listing", location });
      invoke<FolderListing | null>("list_folder", { location }).then(
        (listing) =>
          dispatch(
            listing
              ? { type: "listed", location, listing }
              : { type: "failed", location, error: null }
          ),
        (e) => dispatch({ type: "failed", location, error: String(e) })
      );
    }
  }, [active, state]);

  const onFocus = useEffectEvent(() => {
    // Nothing listed: the document's folder failed, so ask again
    if (state.root === null && currentPath) anchor(currentPath);
    dispatch({ type: "stale", remote: false });
  });

  // What a closed Files, and then an unfocused window, may have missed
  useEffect(() => {
    if (!active) return;
    dispatch({ type: "stale", remote: false });
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);

  const toggle = useCallback((location: string) => dispatch({ type: "toggle", location }), []);
  const up = useCallback(() => dispatch({ type: "up" }), []);
  const reveal = useCallback(() => dispatch({ type: "reveal" }), []);
  const refresh = useCallback(() => dispatch({ type: "stale", remote: true }), []);

  return useMemo(() => {
    const rootListing = state.root === null ? null : state.folders.get(state.root)?.listing;
    return {
      root: state.root,
      rootName: rootListing?.name ?? null,
      canGoUp: (rootListing?.ancestors.length ?? 0) > 0,
      rows: visibleRows(state),
      error: state.error,
      reveals: state.reveals,
      toggle,
      up,
      reveal,
      refresh,
    };
  }, [state, toggle, up, reveal, refresh]);
}
