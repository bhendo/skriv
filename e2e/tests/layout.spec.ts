import type { Page } from "@playwright/test";
import { test, expect, MOD, box, closeFiles, longDoc, openOutline } from "../fixtures";

// #156: Files on the left, the outline in the editor's right margin, and a
// text column sized from the editor area rather than the window.

const DOC = longDoc(5);

/** The text column: a line spans the content box less its side padding. */
function textBox(page: Page) {
  return box(page.locator(".live-preview-editor .cm-line").first());
}

test.describe("Outline placement", () => {
  test.describe("in a wide window", () => {
    test.use({ viewport: { width: 1920, height: 900 } });

    test("sits in the right margin without moving the text", async ({ page, loadApp }) => {
      await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
      const before = await textBox(page);

      await openOutline(page);
      const outline = await box(page.locator(".outline"));

      expect(await textBox(page)).toEqual(before);
      expect(outline.x + outline.width).toBeCloseTo(1920 - 24, 0);
      expect(outline.width).toBeCloseTo(200, 0);
      expect(outline.x - (before.x + before.width)).toBeGreaterThanOrEqual(32);
    });
  });

  test.describe("in a window too narrow for the margin", () => {
    test.use({ viewport: { width: 1500, height: 900 } });

    test("reserves its space and centers the column in what's left", async ({ page, loadApp }) => {
      await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
      await closeFiles(page);
      const before = await textBox(page);

      await openOutline(page);
      const outline = await box(page.locator(".outline"));
      const scrollerLocator = page.locator(".live-preview-editor .cm-scroller");
      const scroller = await box(scrollerLocator);
      const content = await box(page.locator(".live-preview-editor .cm-content"));
      const text = await textBox(page);

      // The column keeps its width and moves left, clear of the outline
      expect(text.width).toBeCloseTo(before.width, 0);
      expect(text.x).toBeLessThan(before.x);
      expect(outline.x - (text.x + text.width)).toBeGreaterThanOrEqual(32);
      // The reserve: inset 24 + width 200 + gap 32, less the 60 px side padding
      const reserve = await scrollerLocator.evaluate((el) => getComputedStyle(el).paddingRight);
      expect(reserve).toBe("196px");
      // Centered between the area's left edge and the reserved span
      const reserved = scroller.x + scroller.width - parseFloat(reserve);
      const leftMargin = content.x - scroller.x;
      const rightMargin = reserved - (content.x + content.width);
      expect(Math.abs(leftMargin - rightMargin)).toBeLessThan(2);
      // The scrollbar stays at the window edge (#90)
      expect(scroller.x + scroller.width).toBeGreaterThanOrEqual(1500 - 1);
    });
  });

  test("keeps the text clear of it in a new window's size", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 1200, height: 700 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await openOutline(page);
    const outline = await box(page.locator(".outline"));
    const text = await textBox(page);

    expect(outline.x - (text.x + text.width)).toBeGreaterThanOrEqual(32);
    // With Files open too, the column keeps about 640 px of text
    expect(text.width).toBeGreaterThan(600);
  });
});

test.describe("Text column", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("sizes from the editor area, not the window", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    // Files open: the area is under 1400 px, so the 860 px column
    expect((await textBox(page)).width).toBeCloseTo(860, 0);

    await closeFiles(page);
    expect((await textBox(page)).width).toBeCloseTo(1024, 0);
  });

  test("narrows its side padding in a small area", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 800, height: 700 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await expect(page.locator(".live-preview-editor .cm-content")).toHaveCSS(
      "padding-left",
      "28px"
    );
  });
});

test("the search bar clears the outline button", async ({ page, loadApp }) => {
  await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
  await page.keyboard.press(`${MOD}+f`);

  const search = await box(page.locator(".search-bar"));
  const toggle = await box(page.getByRole("button", { name: "Toggle Outline" }));

  expect(search.x + search.width).toBeLessThanOrEqual(toggle.x);
});
