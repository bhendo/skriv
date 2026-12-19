import type { FolderListing } from "../../types/folder";

/** The folders above `location`, nearest first, as the backend lists them (#185). */
function ancestorsOf(location: string): string[] {
  const s3 = location.startsWith("s3://");
  const segments = location
    .replace(/^s3:\/\//, "")
    .split("/")
    .filter(Boolean);
  // Above the first segment is the disk root; above a bucket, nothing
  const top = s3 ? 1 : 0;
  const above: string[] = [];
  for (let n = segments.length - 1; n >= top; n--) {
    const path = segments.slice(0, n).join("/");
    above.push(s3 ? `s3://${path}/` : `/${path}`);
  }
  return above;
}

/**
 * The listing of `location` as the backend returns it (#183): a local
 * directory (`/notes`) or an S3 folder (`s3://bucket/notes/`), named by its
 * last segment, under the folders its location names, holding the named
 * sub-folders and markdown files.
 */
export function folderListing(
  location: string,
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
    ancestors: ancestorsOf(location),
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
