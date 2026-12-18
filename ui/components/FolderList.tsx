import type { FolderEntries } from "../types/folder";

interface FolderListProps {
  /** What the folder holds; null while nothing is listed. */
  entries: FolderEntries | null;
  /** Go to the folder above. Left out where there is none. */
  onUp?: () => void;
  onFolder: (location: string) => void;
  onFile: (path: string) => void;
  /** The open document, highlighted when it is in this folder. */
  activePath?: string | null;
}

/**
 * One level of a folder as rows (#183): Up, its sub-folders, then its
 * markdown files. The Files panel and the Open from S3 browser both move
 * from folder to folder through it.
 */
export function FolderList({ entries, onUp, onFolder, onFile, activePath }: FolderListProps) {
  const empty = entries !== null && entries.folders.length === 0 && entries.files.length === 0;
  return (
    <>
      {onUp && (
        <button className="sidebar-item sidebar-folder" onClick={onUp}>
          ↑ Up
        </button>
      )}
      {entries?.folders.map((folder) => (
        <button
          key={folder.path}
          className="sidebar-item sidebar-folder"
          title={folder.path}
          onClick={() => onFolder(folder.path)}
        >
          {folder.name}/
        </button>
      ))}
      {entries?.files.map((file) => (
        <button
          key={file.path}
          className={file.path === activePath ? "sidebar-item active" : "sidebar-item"}
          title={file.path}
          onClick={() => onFile(file.path)}
        >
          {file.name}
        </button>
      ))}
      {empty && <div className="sidebar-empty">No folders or markdown files here</div>}
      {entries?.truncated && <div className="sidebar-empty">Showing only the first entries</div>}
    </>
  );
}
