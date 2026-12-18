import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import type { TreeRow } from "../files/tree";
import { revealInList } from "../utils/revealInList";

interface FileTreeProps {
  /** The id of the heading that names the tree's root. */
  labelledBy: string;
  rows: readonly TreeRow[];
  /** The open document, marked where its row shows. */
  activePath: string | null;
  /** Goes up each time the tree moves to show the open document: its row is scrolled to. */
  reveals: number;
  /** The element the tree scrolls in. */
  scrollerRef: RefObject<HTMLElement | null>;
  onToggle: (location: string) => void;
  onFile: (path: string) => void;
}

/** What makes a row a control: in the tab order, pressed by a click, Enter or Space. */
function pressable(press: () => void) {
  return {
    tabIndex: 0,
    onClick: press,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      press();
    },
  };
}

/** A folder's mark, which skriv.css turns down while the folder is open. */
function Chevron() {
  return (
    <svg className="tree-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path
        d="M3.5 2 6.5 5 3.5 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The Files tree's rows (#185): folders that open in place, each one's
 * sub-folders and then its markdown files indented beneath it. A flat list
 * of `treeitem`s that carry their level, not nested groups: the rows come
 * from `visibleRows` already in order.
 */
export function FileTree({
  labelledBy,
  rows,
  activePath,
  reveals,
  scrollerRef,
  onToggle,
  onFile,
}: FileTreeProps) {
  const activeRef = useRef<HTMLDivElement>(null);
  // The folders down to the document list after the tree moves, so its row
  // may not be there yet: the move stays owed until it is.
  const owed = useRef(false);
  useEffect(() => {
    owed.current = true;
  }, [reveals]);
  useEffect(() => {
    if (!owed.current || !activeRef.current || !scrollerRef.current) return;
    owed.current = false;
    revealInList(scrollerRef.current, activeRef.current);
  });

  return (
    <div role="tree" aria-labelledby={labelledBy} className="tree">
      {rows.map((row) => {
        const item = {
          role: "treeitem",
          "aria-level": row.depth + 1,
          style: { "--tree-depth": row.depth } as CSSProperties,
        };
        if (row.kind === "note") {
          return (
            <div
              key={row.key}
              {...item}
              aria-disabled="true"
              className={row.error ? "tree-note error" : "tree-note"}
            >
              {row.text}
            </div>
          );
        }
        if (row.kind === "folder") {
          return (
            <div
              key={row.key}
              {...item}
              {...pressable(() => onToggle(row.location))}
              aria-expanded={row.expanded}
              className="sidebar-item tree-row"
              title={row.location}
            >
              <Chevron />
              <span className="tree-name">{row.name}</span>
            </div>
          );
        }
        const active = row.path === activePath;
        return (
          <div
            key={row.key}
            ref={active ? activeRef : undefined}
            {...item}
            {...pressable(() => onFile(row.path))}
            aria-current={active || undefined}
            className={active ? "sidebar-item tree-row active" : "sidebar-item tree-row"}
            title={row.path}
          >
            <span className="tree-chevron" />
            <span className="tree-name">{row.name}</span>
          </div>
        );
      })}
    </div>
  );
}
