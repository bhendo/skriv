import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OutlinePanel, PEEK_CLOSE_MS, PEEK_OPEN_MS } from "../../components/OutlinePanel";
import type { TocHeading } from "../../types/toc";

const HEADINGS: TocHeading[] = [
  { level: 1, text: "Title", pos: 0 },
  { level: 2, text: "Background", pos: 30 },
  { level: 3, text: "Details", pos: 60 },
  { level: 2, text: "Results", pos: 90 },
];

type Props = React.ComponentProps<typeof OutlinePanel>;

/** The outline as a list in the margin, unless overridden. */
function renderOutline(overrides: Partial<Props> = {}) {
  const props: Props = {
    headings: HEADINGS,
    activeIndex: -1,
    onHeadingSelect: vi.fn(),
    listWidth: 200,
    getScroller: () => null,
    ...overrides,
  };
  const result = render(<OutlinePanel {...props} />);
  return { ...result, props };
}

/** Stub an element's on-screen box: jsdom lays nothing out. */
function stubBox(el: Element, top: number, height: number): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: top, width: 200, height })
  );
}

describe("OutlinePanel in the margin", () => {
  it("leaves out the single title and indents from the highest level left", () => {
    renderOutline();

    const depth = (name: string) =>
      screen.getByRole("button", { name }).style.getPropertyValue("--depth");
    expect(screen.queryByRole("button", { name: "Title" })).toBeNull();
    expect(depth("Background")).toBe("0");
    expect(depth("Details")).toBe("1");
    expect(depth("Results")).toBe("0");
  });

  it("is as wide as the margin allows", () => {
    renderOutline({ listWidth: 172 });

    expect(screen.getByRole("navigation", { name: "Outline" }).style.width).toBe("172px");
  });

  it("calls onHeadingSelect with the clicked heading", async () => {
    const { props } = renderOutline();

    await userEvent.click(screen.getByRole("button", { name: "Details" }));

    expect(props.onHeadingSelect).toHaveBeenCalledWith(HEADINGS[2]);
  });

  it("marks only the active heading, counted in the full heading list", () => {
    renderOutline({ activeIndex: 2 });

    const details = screen.getByRole("button", { name: "Details" });
    expect(details.getAttribute("aria-current")).toBe("true");
    expect(details.className).toContain("active");
    expect(screen.getByRole("button", { name: "Background" }).hasAttribute("aria-current")).toBe(
      false
    );
  });

  it("scrolls its list to keep the active heading in view", () => {
    const { rerender, props } = renderOutline({ activeIndex: 1 });
    const list = screen.getByRole("button", { name: "Results" }).parentElement!;
    stubBox(list, 100, 50);
    stubBox(screen.getByRole("button", { name: "Results" }), 170, 20);

    rerender(<OutlinePanel {...props} activeIndex={3} />);

    // Its bottom was 40 px below the list's: scrolled just enough to show it
    expect(list.scrollTop).toBe(40);
  });

  it("moves between entries with the arrow keys", async () => {
    renderOutline();
    screen.getByRole("button", { name: "Background" }).focus();

    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Details" }));

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Results" }));

    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Details" }));
  });

  it("shows an empty state when there are no headings", () => {
    renderOutline({ headings: [] });

    expect(screen.getByText("No headings")).not.toBeNull();
  });

  it("shows the empty state when the title is the only heading", () => {
    renderOutline({ headings: HEADINGS.slice(0, 1), activeIndex: 0 });

    expect(screen.getByText("No headings")).not.toBeNull();
  });
});

describe("OutlinePanel as ticks (#164)", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.querySelector("textarea")?.remove();
  });

  /** A stand-in for the editor, holding focus before the card opens. */
  function focusedEditor(): HTMLTextAreaElement {
    const editor = document.createElement("textarea");
    document.body.append(editor);
    editor.focus();
    return editor;
  }

  const rail = () => screen.getByRole("button", { name: "Outline" });
  const card = () => screen.queryByRole("navigation", { name: "Outline" });
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const mouse = { pointerType: "mouse" };

  /** The ticks, with timers faked for the hover delays. */
  function renderTicks(overrides: Partial<Props> = {}) {
    vi.useFakeTimers();
    return renderOutline({ listWidth: null, ...overrides });
  }

  it("stands in for the list with a tick per entry, the current one marked", () => {
    renderTicks({ activeIndex: 2 });

    const ticks = rail().querySelectorAll(".outline-tick");
    expect(ticks).toHaveLength(3);
    expect([...ticks].map((t) => t.classList.contains("active"))).toEqual([false, true, false]);
    expect((ticks[1] as HTMLElement).style.getPropertyValue("--depth")).toBe("1");
    expect(card()).toBeNull();
    expect(rail().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the list as a card once the pointer rests on the ticks", () => {
    renderTicks();

    fireEvent.pointerEnter(rail(), mouse);
    wait(PEEK_OPEN_MS - 1);
    expect(card()).toBeNull();

    wait(1);
    expect(card()).not.toBeNull();
    expect(rail().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Details" })).not.toBeNull();
    // A peek leaves focus where it was
    expect(document.activeElement).toBe(document.body);
  });

  it("doesn't open for a pointer passing over", () => {
    renderTicks();

    fireEvent.pointerEnter(rail(), mouse);
    wait(PEEK_OPEN_MS / 2);
    fireEvent.pointerLeave(rail(), mouse);
    wait(PEEK_OPEN_MS * 4);

    expect(card()).toBeNull();
  });

  it("closes shortly after the pointer leaves, unless it comes back", () => {
    renderTicks();
    fireEvent.pointerEnter(rail(), mouse);
    wait(PEEK_OPEN_MS);

    fireEvent.pointerLeave(card()!, mouse);
    wait(PEEK_CLOSE_MS - 1);
    fireEvent.pointerEnter(card()!, mouse);
    wait(PEEK_CLOSE_MS * 4);
    expect(card()).not.toBeNull();

    fireEvent.pointerLeave(card()!, mouse);
    wait(PEEK_CLOSE_MS);
    expect(card()).toBeNull();
  });

  it("leaves touch and pen to a tap", () => {
    renderTicks();

    fireEvent.pointerEnter(rail(), { pointerType: "touch" });
    wait(PEEK_OPEN_MS * 4);

    expect(card()).toBeNull();
  });

  it("passes a wheel on to the document and cancels a pending open", () => {
    const scroller = document.createElement("div");
    scroller.scrollBy = vi.fn() as typeof scroller.scrollBy;
    renderTicks({ getScroller: () => scroller });

    fireEvent.pointerEnter(rail(), mouse);
    fireEvent.wheel(rail(), { deltaX: 0, deltaY: 120 });
    wait(PEEK_OPEN_MS * 4);

    expect(card()).toBeNull();
    expect(scroller.scrollBy).toHaveBeenCalledWith(0, 120);

    // A wheel counting lines, not pixels
    fireEvent.wheel(rail(), { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(scroller.scrollBy).toHaveBeenLastCalledWith(0, 48);
  });

  it("after a wheel, opens again once the pointer moves, not on a scroll's hover update", () => {
    renderTicks({ getScroller: () => null });
    fireEvent.pointerEnter(rail(), mouse);
    fireEvent.wheel(rail(), { deltaY: 120 });

    fireEvent.pointerMove(rail(), { ...mouse, movementX: 0, movementY: 0 });
    wait(PEEK_OPEN_MS * 4);
    expect(card()).toBeNull();

    fireEvent.pointerMove(rail(), { ...mouse, movementX: 0, movementY: 3 });
    wait(PEEK_OPEN_MS);
    expect(card()).not.toBeNull();
  });

  it("pins the card on a click, focusing the current entry; Escape gives focus back", () => {
    const editor = focusedEditor();
    renderTicks({ activeIndex: 3 });

    fireEvent.click(rail());
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Results" }));

    // Pinned: the pointer leaving doesn't close it
    fireEvent.pointerLeave(card()!, mouse);
    wait(PEEK_CLOSE_MS * 4);
    expect(card()).not.toBeNull();

    // Handled here, so nothing else also closes on it
    expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(false);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it("leaves focus where it was on a press, which some engines would move to the strip", () => {
    focusedEditor();
    renderTicks();

    expect(fireEvent.mouseDown(rail())).toBe(false);
  });

  it("closes the card on a press elsewhere", () => {
    renderTicks();
    fireEvent.click(rail());

    fireEvent.pointerDown(document.body);

    expect(card()).toBeNull();
  });

  it("selects a heading picked in the card and closes it", () => {
    const { props } = renderTicks();
    fireEvent.click(rail());

    fireEvent.click(screen.getByRole("button", { name: "Results" }));

    expect(props.onHeadingSelect).toHaveBeenCalledWith(HEADINGS[3]);
    expect(card()).toBeNull();
  });

  it("shows nothing for a document without headings", () => {
    renderTicks({ headings: [] });

    expect(screen.queryByRole("button")).toBeNull();
  });
});
