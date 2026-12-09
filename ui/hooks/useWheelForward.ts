import { useEffect, useEffectEvent, type RefObject } from "react";

/**
 * A pause this long between wheel events ends a gesture. It's Chromium's
 * latching window for a mouse wheel, which reports no gesture phases.
 */
export const WHEEL_GESTURE_GAP_MS = 500;

/** Pixels per line, for a wheel that counts lines instead of pixels. */
const LINE_PX = 16;

/** Overflow values a wheel scrolls. Hidden and clip scroll only from script. */
const WHEEL_SCROLLS = new Set(["auto", "scroll", "overlay"]);

/** Whether `el` has a pixel or more left to scroll itself in the wheel's direction. */
function scrollsToward(el: Element, dx: number, dy: number): boolean {
  const style = getComputedStyle(el);
  const room = (overflow: string, delta: number, at: number, end: number) =>
    delta !== 0 && WHEEL_SCROLLS.has(overflow) && (delta < 0 ? at : end - at) >= 1;
  return (
    room(style.overflowY, dy, el.scrollTop, el.scrollHeight - el.clientHeight) ||
    room(style.overflowX, dx, el.scrollLeft, el.scrollWidth - el.clientWidth)
  );
}

/** Whether something from `target` up to `root`, not counting it, scrolls that way. */
function scrollsUnderPointer(target: Element, root: Element, dx: number, dy: number): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (scrollsToward(el, dx, dy)) return true;
  }
  return false;
}

/**
 * Pass a wheel over `overlaysRef`'s element on to the document scroller when
 * nothing under the pointer can scroll that way (#167): the browser chains a
 * wheel only to ancestors, and the scroller isn't one. As with the browser's
 * own chaining, a gesture keeps its first choice: a flick that runs a long
 * list to its end stops there, and the next one scrolls the document.
 */
export function useWheelForward(
  overlaysRef: RefObject<HTMLElement | null>,
  getScroller: () => HTMLElement | null
): void {
  const scroller = useEffectEvent(getScroller);

  useEffect(() => {
    const overlays = overlaysRef.current;
    if (!overlays) return;
    // The gesture under way: whether it goes to the document, and its last wheel's time
    let gesture: { forward: boolean; at: number } | null = null;

    const onWheel = (e: WheelEvent) => {
      // Ctrl is a trackpad pinch, which zooms rather than scrolls. A wheel
      // with no movement shows no direction to decide a gesture by.
      if (e.ctrlKey || (e.deltaX === 0 && e.deltaY === 0)) return;
      const target = scroller();
      if (!target) return;

      const forward =
        gesture && e.timeStamp - gesture.at < WHEEL_GESTURE_GAP_MS
          ? gesture.forward
          : !scrollsUnderPointer(e.target as Element, overlays, e.deltaX, e.deltaY);
      gesture = { forward, at: e.timeStamp };
      if (!forward) return;

      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? target.clientHeight
            : 1;
      target.scrollBy(e.deltaX * unit, e.deltaY * unit);
    };

    // Not passive: the browser scrolls a list before a passive listener
    // hears the wheel, so the list would already look to be at its end. Only
    // a gesture's first wheel waits on this; the rest come after the scroll,
    // and the gesture's choice covers them.
    overlays.addEventListener("wheel", onWheel, { passive: false });
    return () => overlays.removeEventListener("wheel", onWheel);
  }, [overlaysRef]);
}
