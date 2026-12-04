import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OutlinePanel } from "../../components/OutlinePanel";
import type { TocHeading } from "../../types/toc";

const HEADINGS: TocHeading[] = [
  { level: 1, text: "Title", pos: 0 },
  { level: 2, text: "Background", pos: 30 },
  { level: 3, text: "Details", pos: 60 },
  { level: 2, text: "Results", pos: 90 },
];

/** Stub an element's on-screen box: jsdom lays nothing out. */
function stubBox(el: Element, top: number, height: number): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: top, width: 200, height })
  );
}

describe("OutlinePanel", () => {
  it("leaves out the single title and indents from the highest level left", () => {
    render(<OutlinePanel headings={HEADINGS} activeIndex={-1} onHeadingSelect={vi.fn()} />);

    const depth = (name: string) =>
      screen.getByRole("button", { name }).style.getPropertyValue("--depth");
    expect(screen.queryByRole("button", { name: "Title" })).toBeNull();
    expect(depth("Background")).toBe("0");
    expect(depth("Details")).toBe("1");
    expect(depth("Results")).toBe("0");
  });

  it("calls onHeadingSelect with the clicked heading", async () => {
    const onHeadingSelect = vi.fn();
    render(<OutlinePanel headings={HEADINGS} activeIndex={-1} onHeadingSelect={onHeadingSelect} />);

    await userEvent.click(screen.getByRole("button", { name: "Details" }));

    expect(onHeadingSelect).toHaveBeenCalledWith(HEADINGS[2]);
  });

  it("marks only the active heading, counted in the full heading list", () => {
    render(<OutlinePanel headings={HEADINGS} activeIndex={2} onHeadingSelect={vi.fn()} />);

    const details = screen.getByRole("button", { name: "Details" });
    expect(details.getAttribute("aria-current")).toBe("true");
    expect(details.className).toContain("active");
    expect(screen.getByRole("button", { name: "Background" }).hasAttribute("aria-current")).toBe(
      false
    );
  });

  it("scrolls its list to keep the active heading in view", () => {
    const { rerender } = render(
      <OutlinePanel headings={HEADINGS} activeIndex={1} onHeadingSelect={vi.fn()} />
    );
    const list = screen.getByRole("button", { name: "Results" }).parentElement!;
    stubBox(list, 100, 50);
    stubBox(screen.getByRole("button", { name: "Results" }), 170, 20);

    rerender(<OutlinePanel headings={HEADINGS} activeIndex={3} onHeadingSelect={vi.fn()} />);

    // Its bottom was 40 px below the list's: scrolled just enough to show it
    expect(list.scrollTop).toBe(40);
  });

  it("shows an empty state when there are no headings", () => {
    render(<OutlinePanel headings={[]} activeIndex={-1} onHeadingSelect={vi.fn()} />);

    expect(screen.getByText("No headings")).not.toBeNull();
  });

  it("shows the empty state when the title is the only heading", () => {
    render(
      <OutlinePanel headings={HEADINGS.slice(0, 1)} activeIndex={0} onHeadingSelect={vi.fn()} />
    );

    expect(screen.getByText("No headings")).not.toBeNull();
  });
});
