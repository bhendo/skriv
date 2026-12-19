/** A folder's entry: a sub-folder, or a markdown file. */
export interface DirEntryInfo {
  name: string;
  /** A local path, or an `s3://` location (a folder's ends in `/`). */
  path: string;
}

/** What a folder holds, each list sorted by name. */
export interface FolderEntries {
  folders: DirEntryInfo[];
  files: DirEntryInfo[];
  /** The folder held more than the backend reads; the lists are incomplete. */
  truncated: boolean;
}

/** One level of a folder, local or in S3, as the backend lists it (#183). */
export interface FolderListing extends FolderEntries {
  /** The folder listed: a canonical directory, or `s3://bucket/prefix/`. */
  location: string;
  /** What to call it: its last segment, or the bucket at a bucket's root. */
  name: string;
  /**
   * The folders above, nearest first, up to the disk root or the bucket's
   * root, where there are none (#185).
   */
  ancestors: string[];
}
