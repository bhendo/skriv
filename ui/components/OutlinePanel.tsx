import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type { TocHeading } from "../types/toc";
import { outlineEntries, type OutlineEntry } from "../toc/outline";
import { useDismiss } from "../hooks/useDismiss";

/** How long the pointer rests on the ticks before the card opens. */
export const PEEK_OPEN_MS = 250;
/** How long after the pointer leaves the ticks and card that the card closes. */
export const PEEK_CLOSE_MS = 300;

interface OutlinePanelProps {
  headings: TocHeading[];
  /** Index into `headings` of the current one, or -1. */
  activeIndex: number;
  onHeadingSelect: (heading: TocHeading) => void;
  /** The list's width in the right margin, or null for the ticks (useOutlineFit). */
  listWidth: number | null;
  /** The document's scroller: a wheel over the ticks scrolls it. */
  getScroller: () => HTMLElement | null;
}

/**
 * The document's outline, in the editor's right margin (#156). Where the
 * margin holds the list, it shows there; where it doesn't, a strip of ticks
 * stands in, and the list opens over the text as a card (#164).
 */
export function OutlinePanel({
  headings,
  activeIndex,
  onHeadingSelect,
  listWidth,
  getScroller,
}: OutlinePanelProps) {
  const entries = useMemo(() => outlineEntries(headings), [headings]);
  if (listWidth === null) {
    return (
      <OutlineTicks
        entries={entries}
        activeIndex={activeIndex}
        onHeadingSelect={onHeadingSelect}
        getScroller={getScroller}
      />
    );
  }
  return (
    <nav className="outline" aria-label="Outline" style={{ width: listWidth }}>
      <OutlineList entries={entries} activeIndex={activeIndex} onHeadingSelect={onHeadingSelect} />
    </nav>
  );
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

/** Up and Down move between entries; Tab still leaves the list. */
function moveFocus(e: ReactKeyboardEvent<HTMLElement>): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = [...e.currentTarget.querySelectorAll("button")];
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = items[at + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus({ preventScroll: true });
}

interface OutlineListProps {
  entries: OutlineEntry[];
  activeIndex: number;
  onHeadingSelect: (heading: TocHeading) => void;
  /** Focus the current entry, or the first, once shown: the card was pinned. */
  autoFocus?: boolean;
}

/** The label and the entries, in the margin or in the card. */
function OutlineList({ entries, activeIndex, onHeadingSelect, autoFocus }: OutlineListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Follow the current heading, so a long outline never scrolls it out of
  // sight. entries.length, not entries: a typing pause that only shifts
  // heading positions rebuilds the list but moves no entry.
  useEffect(() => {
    if (listRef.current && activeRef.current) revealInList(listRef.current, activeRef.current);
  }, [activeIndex, entries.length]);

  // After the reveal above, so the entry is already in view: preventScroll
  // keeps focus from scrolling the overflow-hidden ancestors.
  useEffect(() => {
    if (!autoFocus) return;
    const entry = activeRef.current ?? listRef.current?.querySelector("button");
    entry?.focus({ preventScroll: true });
  }, [autoFocus]);

  return (
    <>
      <h2 className="outline-title">Outline</h2>
      {entries.length === 0 ? (
        <div className="outline-empty">No headings</div>
      ) : (
        <div className="outline-list" ref={listRef} onKeyDown={moveFocus}>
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
    </>
  );
}

/** The card over the text: shut, open while the pointer is on it, or pinned open. */
type CardState = "closed" | "peek" | "pinned";

type Timer = ReturnType<typeof setTimeout> | undefined;

function clearTimer(timer: { current: Timer }): void {
  clearTimeout(timer.current);
  timer.current = undefined;
}

interface OutlineTicksProps {
  entries: OutlineEntry[];
  activeIndex: number;
  onHeadingSelect: (heading: TocHeading) => void;
  getScroller: () => HTMLElement | null;
}

/**
 * The outline where the margin can't hold the list (#164): one tick per
 * entry, shorter for deeper levels, the current one dark. Resting the
 * pointer on them opens the list as a card over the text, and leaving
 * closes it; a click or Enter pins it until a heading is picked, Escape or
 * a press elsewhere. The card covers the ticks, so the pointer moves onto it
 * without leaving.
 */
function OutlineTicks({ entries, activeIndex, onHeadingSelect, getScroller }: OutlineTicksProps) {
  const [card, setCard] = useState<CardState>("closed");
  const rootRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<Timer>(undefined);
  const closeTimer = useRef<Timer>(undefined);
  // Focus before pinning, given back when Escape closes the card
  const focusBefore = useRef<HTMLElement | null>(null);
  const cardId = useId();

  useEffect(
    () => () => {
      clearTimer(openTimer);
      clearTimer(closeTimer);
    },
    []
  );

  const close = () => {
    clearTimer(openTimer);
    clearTimer(closeTimer);
    setCard("closed");
  };

  const armOpen = () => {
    openTimer.current = setTimeout(() => {
      openTimer.current = undefined;
      setCard("peek");
    }, PEEK_OPEN_MS);
  };

  // Hover is for a mouse; touch and pen open the card with a tap.
  const onPointerEnter = (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimer(closeTimer);
    if (card === "closed") armOpen();
  };
  // A wheel cancels a pending open; moving on rearms it. A move with no
  // movement is the browser updating hover after a scroll, not the user.
  const onPointerMove = (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse" || card !== "closed" || openTimer.current) return;
    if (e.movementX === 0 && e.movementY === 0) return;
    armOpen();
  };
  const onPointerLeave = () => {
    clearTimer(openTimer);
    if (card === "peek") closeTimer.current = setTimeout(close, PEEK_CLOSE_MS);
  };

  // The ticks sit outside the scroller, so a wheel over them would scroll
  // nothing: pass it on to the document.
  const onWheel = (e: ReactWheelEvent) => {
    clearTimer(openTimer);
    const scroller = getScroller();
    if (!scroller) return;
    const unit =
      e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? scroller.clientHeight
          : 1;
    scroller.scrollBy(e.deltaX * unit, e.deltaY * unit);
  };

  const pin = () => {
    clearTimer(openTimer);
    clearTimer(closeTimer);
    focusBefore.current = document.activeElement as HTMLElement | null;
    setCard("pinned");
  };

  useDismiss(rootRef, card !== "closed", () => {
    const focusInCard = rootRef.current?.contains(document.activeElement) ?? false;
    close();
    if (focusInCard) focusBefore.current?.focus({ preventScroll: true });
  });

  const select = (heading: TocHeading) => {
    close();
    onHeadingSelect(heading);
  };

  if (entries.length === 0) return null;
  return (
    <div
      className="outline-ticks"
      ref={rootRef}
      onPointerEnter={onPointerEnter}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      <button
        className="outline-rail"
        aria-label="Outline"
        aria-expanded={card !== "closed"}
        aria-controls={card !== "closed" ? cardId : undefined}
        // Some engines focus a pressed button; keep focus where it was, for
        // pin to note and Escape to give back
        onMouseDown={(e) => e.preventDefault()}
        onClick={pin}
        onWheel={onWheel}
      >
        {entries.map(({ index, depth }) => (
          <span
            key={index}
            className={index === activeIndex ? "outline-tick active" : "outline-tick"}
            style={{ "--depth": depth } as CSSProperties}
          />
        ))}
      </button>
      {card !== "closed" && (
        <nav id={cardId} className="outline outline-card" aria-label="Outline">
          <OutlineList
            entries={entries}
            activeIndex={activeIndex}
            onHeadingSelect={select}
            autoFocus={card === "pinned"}
          />
        </nav>
      )}
    </div>
  );
}
