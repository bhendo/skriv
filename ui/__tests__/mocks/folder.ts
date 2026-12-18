import type { FolderListing } from "../../types/folder";

/**
 * The listing of `location` as the backend returns it (#183): a local
 * directory (`/notes`) or an S3 folder (`s3://bucket/notes/`), named by its
 * last segment, holding the named sub-folders and markdown files.
 */
export function folderListing(
  location: string,
  parent: string | null,
  {
    folders = [],
    files = [],
    truncated = false,
  }: { folders?: string[]; files?: string[]; truncated?: boolean } = {}
): FolderListing {
  const s3 = location.startsWith("s3://");
  const base = location.endsWith("/") ? location : `${location}/`;
  const segments = location.replace(/^s3:\/\//, "").split("/");
  return {
    location,
    name: segments.filter(Boolean).pop() ?? location,
    parent,
    // An S3 folder's location ends in a slash; a local one's doesn't
    folders: folders.map((name) => ({ name, path: `${base}${name}${s3 ? "/" : ""}` })),
    files: files.map((name) => ({ name, path: `${base}${name}` })),
    truncated,
  };
}

/** A command's answer: an Error rejects with its message, as a failed command does. */
export function answer<T>(value: T | Error): Promise<T> {
  return value instanceof Error ? Promise.reject(value.message) : Promise.resolve(value);
}
