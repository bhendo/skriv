import type { FolderListing } from "../types/folder";
import { isS3Uri } from "../utils/path";

/**
 * The Files tree (#185): folders that open in place under a root that stays
 * put. The root starts at the open document's folder, stays while documents
 * beneath it open, and moves only when the user moves it or a document
 * outside it opens. Everything here is state and rows; `useFileTree` does
 * the listing, of whatever `foldersToList` names.
 */

/** One folder of the tree, as far as it has been listed. */
export interface FolderState {
  /** What it holds; null until listed. The last listing stays while another runs. */
  listing: FolderListing | null;
  loading: boolean;
  /** Why the last listing failed. */
  error: string | null;
  /** It may have changed since it listed: to be listed again while it is in view. */
  stale: boolean;
}

export interface TreeState {
  /** The folder the tree hangs from; null until a document's folder lists, and when it can't. */
  root: string | null;
  /**
   * The folders open beneath the root. Kept when the root moves, so a folder
   * the tree comes back to opens as it was left.
   */
  expanded: ReadonlySet<string>;
  /** By location. */
  folders: ReadonlyMap<string, FolderState>;
  /** The open document's folder, once listed: where Reveal leads. */
  docFolder: string | null;
  /**
   * The folder above the root, being listed for the root to move to. The
   * root moves only once it has: a root always has a listing to show.
   */
  rising: string | null;
  /** Why the tree couldn't be placed or moved: the document's folder, or the one above the root, didn't list. */
  error: string | null;
  /** How many times the tree has moved to show the open document; the view scrolls to it on each. */
  reveals: number;
}

export const EMPTY_TREE: TreeState = {
  root: null,
  expanded: new Set(),
  folders: new Map(),
  docFolder: null,
  rising: null,
  error: null,
  reveals: 0,
};

export type TreeAction =
  /** A listing of the folder started. */
  | { type: "listing"; location: string }
  | { type: "listed"; location: string; listing: FolderListing }
  /** The listing failed; with no error, it gave no answer. */
  | { type: "failed"; location: string; error: string | null }
  /** The open document's folder listed. */
  | { type: "anchored"; listing: FolderListing }
  /** The tree already holds the open document's folder, in this listing. */
  | { type: "held"; listing: FolderListing }
  /** It couldn't be. */
  | { type: "unanchored"; error: string | null }
  /** Open the folder, or close it. */
  | { type: "toggle"; location: string }
  /** Move the root to the folder above it, once that has listed. */
  | { type: "up" }
  /** Show the open document again. */
  | { type: "reveal" }
  /**
   * What is in view may have changed. Local folders only, unless `remote`:
   * an S3 folder costs up to ten requests to list, so it waits to be asked.
   */
  | { type: "stale"; remote: boolean };

/**
 * Where the tree sits to show `folder`: under `root` when the folder is the
 * root or beneath it, with the folders between to open; otherwise rooted at
 * the folder itself. The folder's `ancestors` answer both, so no location is
 * taken apart here.
 */
export function placeFolder(
  root: string | null,
  folder: FolderListing
): { root: string; expand: string[] } {
  const depth = root === null ? -1 : folder.ancestors.indexOf(root);
  if (root === null || depth < 0) return { root: folder.location, expand: [] };
  return { root, expand: [folder.location, ...folder.ancestors.slice(0, depth)] };
}

/**
 * `folders` with `location` holding what it did, but for `change`: no longer
 * loading, failed or stale unless that says so.
 */
function withFolder(
  folders: ReadonlyMap<string, FolderState>,
  location: string,
  change: Partial<FolderState>
): ReadonlyMap<string, FolderState> {
  return new Map(folders).set(location, {
    listing: folders.get(location)?.listing ?? null,
    loading: false,
    error: null,
    stale: false,
    ...change,
  });
}

/** `folders` with those of `locations` that have listed marked to list again. */
function withStale(
  folders: ReadonlyMap<string, FolderState>,
  locations: string[]
): ReadonlyMap<string, FolderState> {
  const next = new Map(folders);
  for (const location of locations) {
    const was = next.get(location);
    if (was) next.set(location, { ...was, stale: true });
  }
  return next;
}

/**
 * The tree placed to show the open document, which is in `docFolder`, its row
 * to be scrolled to. What that brings into view (a folder it opens, a root
 * it moves to) may have changed since it listed, so it is listed again.
 */
function shown(state: TreeState, docFolder: FolderListing): TreeState {
  const { root, expand } = placeFolder(state.root, docFolder);
  const moved = root !== state.root;
  const opened = expand.filter((location) => !state.expanded.has(location));
  return {
    ...state,
    root,
    expanded: new Set([...state.expanded, ...expand]),
    folders: withStale(state.folders, moved ? [...opened, root] : opened),
    docFolder: docFolder.location,
    rising: moved ? null : state.rising,
    error: null,
    reveals: state.reveals + 1,
  };
}

/** The listing of the open document's folder. */
function docListing(state: TreeState): FolderListing | null {
  return (state.docFolder !== null && state.folders.get(state.docFolder)?.listing) || null;
}

/** The folder above the root, once the root has listed and where there is one. */
function folderAbove(state: TreeState): string | undefined {
  return state.root === null ? undefined : state.folders.get(state.root)?.listing?.ancestors[0];
}

/** The root moved up to `above`, with the old root open beneath it so the rows keep their shape. */
function raised(state: TreeState, above: string): TreeState {
  if (state.root === null) return state;
  return {
    ...state,
    root: above,
    rising: null,
    expanded: new Set([...state.expanded, state.root]),
  };
}

export function treeReducer(state: TreeState, action: TreeAction): TreeState {
  const { folders } = state;
  switch (action.type) {
    case "listing":
      return { ...state, folders: withFolder(folders, action.location, { loading: true }) };
    case "listed": {
      const { location, listing } = action;
      const next = { ...state, folders: withFolder(folders, location, { listing }) };
      if (location !== state.rising) return next;
      // Unless the root has moved since, and this is no longer the folder above it
      return folderAbove(state) === location ? raised(next, location) : { ...next, rising: null };
    }
    case "failed": {
      const { location, error } = action;
      const next = { ...state, folders: withFolder(folders, location, { error }) };
      // The root stays where it has something to show
      return location === state.rising ? { ...next, rising: null, error } : next;
    }
    case "anchored": {
      const { listing } = action;
      const placed = shown(state, listing);
      return { ...placed, folders: withFolder(placed.folders, listing.location, { listing }) };
    }
    case "held":
      return shown(state, action.listing);
    // Nothing of the previous document's stays, its listings included
    case "unanchored":
      return {
        ...state,
        root: null,
        folders: new Map(),
        docFolder: null,
        rising: null,
        error: action.error,
      };
    case "toggle": {
      const expanded = new Set(state.expanded);
      if (expanded.delete(action.location)) return { ...state, expanded };
      expanded.add(action.location);
      // Listed afresh each time it opens; what it held last shows meanwhile
      return { ...state, expanded, folders: withStale(folders, [action.location]) };
    }
    case "up": {
      const above = folderAbove(state);
      if (above === undefined) return state;
      // Listed again either way. The root moves once the folder above has
      // something to show: now if it listed before, else when its listing
      // lands, and not at all if that fails.
      const next = { ...state, folders: withStale(folders, [above]), error: null };
      return folders.get(above)?.listing ? raised(next, above) : { ...next, rising: above };
    }
    case "reveal": {
      const listing = docListing(state);
      return listing ? shown(state, listing) : state;
    }
    case "stale": {
      const changed = foldersInView(state).filter(
        (location) => action.remote || !isS3Uri(location)
      );
      return { ...state, folders: withStale(folders, changed) };
    }
  }
}

/**
 * The folders whose contents show: the root, and each open folder reached
 * from it through open folders. The way down to the open document counts
 * before its folders have listed, since `ancestors` already names them: they
 * can all be listed at once rather than each after the one above.
 */
export function foldersInView(state: TreeState): string[] {
  const { root, expanded, folders } = state;
  if (root === null) return [];
  const inView = new Set<string>();
  const walk = (location: string) => {
    if (inView.has(location)) return;
    inView.add(location);
    for (const sub of folders.get(location)?.listing?.folders ?? []) {
      if (expanded.has(sub.path)) walk(sub.path);
    }
  };
  walk(root);
  const docFolder = docListing(state);
  if (docFolder) {
    // From just under the root down to the document's folder
    for (const location of placeFolder(root, docFolder).expand.reverse()) {
      if (!expanded.has(location)) break;
      inView.add(location);
    }
  }
  return [...inView];
}

/**
 * The one rule for what to list: a folder in view, or the one the root is
 * moving up to, that hasn't been asked for, or that is stale with no listing
 * on its way. A folder that failed is neither until something makes it
 * stale: being opened again, Refresh, or for a local one the window's focus.
 */
export function foldersToList(state: TreeState): string[] {
  const wanted = foldersInView(state);
  if (state.rising !== null) wanted.push(state.rising);
  return wanted.filter((location) => {
    const folder = state.folders.get(location);
    return !folder || (folder.stale && !folder.loading);
  });
}

/** The listing that holds the document at `path`, if the tree has it. */
export function folderHolding(state: TreeState, path: string): FolderListing | null {
  for (const { listing } of state.folders.values()) {
    if (listing?.files.some((file) => file.path === path)) return listing;
  }
  return null;
}

/** One row of the tree, `depth` folders below the root's own entries. */
export type TreeRow =
  | {
      kind: "folder";
      key: string;
      depth: number;
      name: string;
      location: string;
      expanded: boolean;
    }
  | { kind: "file"; key: string; depth: number; name: string; path: string }
  /** Something to say about the folder above: still loading, empty, cut short, or why it failed. */
  | { kind: "note"; key: string; depth: number; text: string; error: boolean };

/** The tree as rows, top to bottom: each folder's sub-folders, then its markdown files. */
export function visibleRows(state: TreeState): TreeRow[] {
  const { root, expanded, folders } = state;
  const rows: TreeRow[] = [];
  const note = (location: string, depth: number, what: string, text: string, error = false) =>
    rows.push({ kind: "note", key: `${location}\n${what}`, depth, text, error });

  const walk = (location: string, depth: number) => {
    const folder = folders.get(location);
    const listing = folder?.listing;
    if (listing) {
      for (const sub of listing.folders) {
        const open = expanded.has(sub.path);
        rows.push({
          kind: "folder",
          key: sub.path,
          depth,
          name: sub.name,
          location: sub.path,
          expanded: open,
        });
        if (open) walk(sub.path, depth + 1);
      }
      for (const file of listing.files) {
        rows.push({ kind: "file", key: file.path, depth, name: file.name, path: file.path });
      }
      if (listing.folders.length === 0 && listing.files.length === 0) {
        note(location, depth, "empty", "No markdown files");
      }
      if (listing.truncated) note(location, depth, "truncated", "Showing only the first entries");
    } else if (!folder || folder.loading) {
      note(location, depth, "loading", "Loading…");
    }
    if (folder?.error) note(location, depth, "error", folder.error, true);
  };

  if (root !== null) walk(root, 0);
  return rows;
}
