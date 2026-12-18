import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { FolderListing } from "../types/folder";

/**
 * The folder the Files panel shows (#183), which can differ from the open
 * document's: a folder row or Up moves it without changing the document.
 *
 * It starts in the document's folder and returns there whenever the document
 * changes. A file opened from the list is already in the folder shown, so
 * that changes nothing on screen. There is no ceiling: `parent` leads up to
 * the disk root, or to a bucket's root.
 *
 * A hop that fails keeps the folder shown and reports the error. Failing to
 * list the document's own folder clears the list instead, so nothing of the
 * previous document's stays. The last listing stays up while a request runs,
 * and a listing that a later request overtook is dropped.
 */
export function useFolderBrowser(currentPath: string | null): {
  /** The folder shown; null until listed, and when the document's can't be. */
  listing: FolderListing | null;
  /** The location of the document's folder, once listed. */
  docFolder: string | null;
  /** Why the last request failed. */
  error: string | null;
  navigate: (location: string) => void;
} {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [docFolder, setDocFolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every request counts here, and only the latest one's listing is shown;
  // anchors count on their own, since the latest names the document's folder.
  const requestRef = useRef(0);
  const anchorRef = useRef(0);
  const busyRef = useRef(false);

  /**
   * Run a listing command and hand its answer (null when it failed, or gave
   * none) to `show`, unless a later request has started since.
   */
  const load = useCallback(
    (command: Promise<FolderListing | null>, show: (next: FolderListing | null) => void) => {
      const request = ++requestRef.current;
      busyRef.current = true;
      const settle = (next: FolderListing | null, failure: string | null) => {
        if (request !== requestRef.current) return;
        busyRef.current = false;
        setError(failure);
        show(next);
      };
      command.then(
        // null from a backend that doesn't answer (a bare test mock)
        (next) => settle(next ?? null, null),
        (e) => settle(null, String(e))
      );
    },
    []
  );

  /**
   * Show the document's folder, or nothing when it can't be listed. Which
   * folder that is belongs to the document, not to the list: a hop made
   * before the answer arrives overtakes the listing, and must not leave
   * `docFolder` naming the previous document's folder. So the latest anchor
   * records it, whatever the list shows by then.
   */
  const anchor = useCallback(
    (path: string) => {
      const anchoring = ++anchorRef.current;
      const command = invoke<FolderListing | null>("list_document_folder", { path });
      const record = (next: FolderListing | null) => {
        if (anchoring === anchorRef.current) setDocFolder(next?.location ?? null);
      };
      command.then(record, () => record(null));
      load(command, setListing);
    },
    [load]
  );
  /** Show another folder, staying where it is when that one can't be listed. */
  const navigate = useCallback(
    (location: string) =>
      load(invoke<FolderListing | null>("list_folder", { location }), (next) => {
        if (next) setListing(next);
      }),
    [load]
  );

  useEffect(() => {
    if (currentPath) anchor(currentPath);
  }, [currentPath, anchor]);

  // No directory watcher: list the folder shown again when the window
  // regains focus. A request already running brings an answer as fresh, and
  // a refetch here would overtake it and drop the hop it was making.
  const shown = listing?.location ?? null;
  useEffect(() => {
    const onFocus = () => {
      if (busyRef.current) return;
      if (shown !== null) navigate(shown);
      else if (currentPath) anchor(currentPath);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [shown, currentPath, navigate, anchor]);

  return { listing, docFolder, error, navigate };
}
