import { folderListing } from "./folder";
import type { TreeRow } from "../../files/tree";

/**
 * A small disk for the Files tree's tests (#185):
 *
 *     /
 *     ├── notes/      current.md
 *     │   ├── drafts/     idea.md
 *     │   │   └── old/        first.md
 *     │   └── work/       plan.md
 *     └── other/      else.md
 */
export const NOTES = folderListing("/notes", {
  folders: ["drafts", "work"],
  files: ["current.md"],
});
export const DRAFTS = folderListing("/notes/drafts", { folders: ["old"], files: ["idea.md"] });
export const OLD = folderListing("/notes/drafts/old", { files: ["first.md"] });
export const WORK = folderListing("/notes/work", { files: ["plan.md"] });
export const DISK = folderListing("/", { folders: ["notes", "other"] });
export const OTHER = folderListing("/other", { files: ["else.md"] });

/** Rows as text, indented by depth: `▾ drafts`, `▸ work`, `current.md`, `(a note)`. */
export function drawRows(rows: readonly TreeRow[]): string[] {
  return rows.map((row) => {
    const indent = "  ".repeat(row.depth);
    if (row.kind === "folder") return `${indent}${row.expanded ? "▾" : "▸"} ${row.name}`;
    return row.kind === "file" ? indent + row.name : `${indent}(${row.text})`;
  });
}
