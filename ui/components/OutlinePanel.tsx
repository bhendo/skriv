import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import type { TocHeading } from "../types/toc";
import { outlineEntries } from "../toc/outline";

interface OutlinePanelProps {
  headings: TocHeading[];
  /** Index into `headings` of the current one, or -1. */
  activeIndex: number;
  onHeadingSelect: (heading: TocHeading) => void;
}

/**
 * Scroll `list` the least that shows all of `item`. Not scrollIntoView, which
 * would also scroll the overflow-hidden ancestors the outline sits in.
 */
function revealInList(list: HTMLElement, item: HTMLElement): void {
  const listBox = list.getBoundingClientRect();
  const itemBox = item.getBoundingClientRect();
  if (itemBox.top < listBox.top) list.scrollTop -= listBox.top - itemBox.top;
  else if (itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.bottom - listBox.bottom;
}

/** The document's outline, in the editor's right margin (#156). */
export function OutlinePanel({ headings, activeIndex, onHeadingSelect }: OutlinePanelProps) {
  const entries = useMemo(() => outlineEntries(headings), [headings]);
  const listRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Follow the current heading, so a long outline never scrolls it out of
  // sight. entries.length, not entries: a typing pause that only shifts
  // heading positions rebuilds the list but moves no entry.
  useEffect(() => {
    if (listRef.current && activeRef.current) revealInList(listRef.current, activeRef.current);
  }, [activeIndex, entries.length]);

  return (
    <nav className="outline" aria-label="Outline">
      <h2 className="outline-title">Outline</h2>
      {entries.length === 0 ? (
        <div className="outline-empty">No headings</div>
      ) : (
        <div className="outline-list" ref={listRef}>
          {entries.map(({ heading, index, depth }) => (
            <button
              // Index key on purpose: the list is fully replaced per extraction
              // and the buttons are stateless, so shifting positions patch in
              // place instead of remounting every item below an edit.
              key={index}
              ref={index === activeIndex ? activeRef : undefined}
              className={index === activeIndex ? "outline-item active" : "outline-item"}
              // skriv.css indents by depth
              style={{ "--depth": depth } as CSSProperties}
              aria-current={index === activeIndex ? "true" : undefined}
              onClick={() => onHeadingSelect(heading)}
            >
              {heading.text}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
