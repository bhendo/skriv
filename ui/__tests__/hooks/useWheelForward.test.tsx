import { describe, it, expect, vi, beforeEach } from "vitest";
import { useRef } from "react";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useWheelForward, WHEEL_GESTURE_GAP_MS } from "../../hooks/useWheelForward";

/**
 * The editor area in small: the document's scroller, and beside it the
 * overlays, an outline whose list scrolls when it runs long and a strip that
 * never scrolls itself (overflow hidden, like the ticks).
 */
function Area({ getScroller }: { getScroller: () => HTMLElement | null }) {
  const overlaysRef = useRef<HTMLDivElement>(null);
  useWheelForward(overlaysRef, getScroller);
  return (
    <div>
      <div data-testid="scroller">
        <p>Text</p>
      </div>
      <div ref={overlaysRef}>
        <nav>
          <h2>Outline</h2>
          <div data-testid="list" style={{ overflowY: "auto" }}>
            <button>Entry</button>
          </div>
        </nav>
        <div data-testid="strip" style={{ overflow: "hidden" }} />
      </div>
    </div>
  );
}

/** jsdom lays nothing out: give `el` a scroll height, a view height and a position. */
function stubScroll(el: HTMLElement, scrollHeight: number, clientHeight: number, scrollTop = 0) {
  Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
  el.scrollTop = scrollTop;
}

describe("useWheelForward (#167)", () => {
  let scroller: HTMLElement;
  // The events' clock. jsdom stamps them from its own Date.now, which fake
  // timers don't reach, so each wheel is stamped by hand.
  let now: number;
  /** The time between wheels within a gesture: one frame. */
  const STEP = 16;
  const list = () => screen.getByTestId("list");
  const entry = () => screen.getByRole("button", { name: "Entry" });

  /**
   * A wheel over `el`, a step after the last; whether the hook took it.
   * Cancelable unless `init` says not, as a gesture's first wheel is: once
   * a gesture is left to it, the browser lets listeners cancel no more.
   */
  function wheel(el: Element, init: WheelEventInit): boolean {
    const event = createEvent.wheel(el, init);
    Object.defineProperty(event, "timeStamp", { value: (now += STEP) });
    fireEvent(el, event);
    return event.defaultPrevented;
  }

  /** Long enough that the next wheel starts a new gesture. */
  const pause = (ms = WHEEL_GESTURE_GAP_MS) => (now += ms);

  beforeEach(() => {
    now = 1000;
    render(<Area getScroller={() => scroller} />);
    scroller = screen.getByTestId("scroller");
    stubScroll(scroller, 5000, 600);
    scroller.scrollBy = vi.fn() as typeof scroller.scrollBy;
  });

  it("passes a wheel over what can't scroll on to the document, and takes it", () => {
    stubScroll(list(), 100, 100);

    // Taken: left to the browser too, it would bounce the whole window
    expect(wheel(entry(), { deltaX: 4, deltaY: 120 })).toBe(true);
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(4, 120);

    wheel(screen.getByRole("heading", { name: "Outline" }), { deltaY: -60 });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, -60);
  });

  it("leaves a wheel to a list that can scroll that way, and passes it on at the list's end", () => {
    stubScroll(list(), 400, 100, 0);
    expect(wheel(entry(), { deltaY: 120 })).toBe(false);
    expect(scroller.scrollBy).not.toHaveBeenCalled();

    // Already at the top, so up is the document's
    pause();
    wheel(entry(), { deltaY: -120 });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, -120);

    // At the bottom, a fraction short as a scaled display can leave it
    pause();
    list().scrollTop = 299.5;
    wheel(entry(), { deltaY: 120 });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, 120);
  });

  it("leaves the rest of a gesture to the list, and takes the browser's next one", () => {
    stubScroll(list(), 400, 100, 0);
    wheel(entry(), { deltaY: 120 });

    // The list ran to its end mid-gesture: the rest of the flick stops there
    list().scrollTop = 300;
    pause(WHEEL_GESTURE_GAP_MS - STEP - 1);
    wheel(entry(), { deltaY: 120, cancelable: false });
    expect(scroller.scrollBy).not.toHaveBeenCalled();

    // A swipe hard on its heels, without a pause: the browser starts a new
    // gesture, and its first wheel is cancelable again
    wheel(entry(), { deltaY: 120 });
    expect(scroller.scrollBy).toHaveBeenCalledTimes(1);
  });

  it("holds on to a gesture it takes until a pause", () => {
    stubScroll(list(), 400, 100, 300);
    wheel(entry(), { deltaY: 120 });

    // The list moved to follow the document's current heading, and can
    // scroll again: the gesture is still the document's
    list().scrollTop = 200;
    wheel(entry(), { deltaY: 120 });
    wheel(entry(), { deltaY: -120 });
    expect(scroller.scrollBy).toHaveBeenCalledTimes(3);

    pause();
    expect(wheel(entry(), { deltaY: 120 })).toBe(false);
    expect(scroller.scrollBy).toHaveBeenCalledTimes(3);
  });

  it("counts overflow hidden as not scrolling", () => {
    const strip = screen.getByTestId("strip");
    stubScroll(strip, 400, 100, 0);

    wheel(strip, { deltaY: 120 });

    expect(scroller.scrollBy).toHaveBeenCalledWith(0, 120);
  });

  it("converts a wheel counting lines or pages to pixels", () => {
    wheel(entry(), { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, 48);

    wheel(entry(), { deltaY: 1, deltaMode: WheelEvent.DOM_DELTA_PAGE });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, 600);
  });

  it("leaves a pinch alone", () => {
    wheel(entry(), { deltaY: 120, ctrlKey: true });

    expect(scroller.scrollBy).not.toHaveBeenCalled();
  });

  it("decides a gesture by its first wheel that moves", () => {
    stubScroll(list(), 400, 100, 0);

    wheel(entry(), { deltaX: 0, deltaY: 0 });
    wheel(entry(), { deltaY: 120 });

    expect(scroller.scrollBy).not.toHaveBeenCalled();
  });
});
