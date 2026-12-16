import { test, expect, box } from "../fixtures";
import type { Locator } from "@playwright/test";

// Column widths follow the content: cells wrap at word boundaries, short
// columns keep to one line, and a table too wide for the editor scrolls
// inside its own block (#178).

const LONG = Array.from({ length: 60 }, (_, k) => `word${k}`).join(" ");

/** A label column and a column of short phrases beside two columns that
    each hold a long cell. */
const LABELLED = `# Identity

|  | CC | GLM | Remark |
| --- | --- | --- | --- |
| Harness | Claude Code | opencode | |
| Run window (UTC) | 2026-11-11 11:29:31 | 2026-11-13 09:30:58 | |
| Notes | ${LONG} | ${LONG} | configuration management review pending approval |
`;

/** Six columns of tokens with nowhere to break: wider than any editor. */
const token = (c: number) => `column${c}_${"x".repeat(40)}`;
const WIDE_COLUMNS = [1, 2, 3, 4, 5, 6];
const WIDE = `# Wide

| ${WIDE_COLUMNS.map((c) => `H${c}`).join(" | ")} |
| ${WIDE_COLUMNS.map(() => "---").join(" | ")} |
| ${WIDE_COLUMNS.map(token).join(" | ")} |
`;

/** How many lines `text` occupies inside `cell`. */
async function lineCount(cell: Locator, text: string): Promise<number> {
  return cell.evaluate((el, text) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(text) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    }
    return 0;
  }, text);
}

// Playwright hides scrollbars in headless runs, and the scrollbar test
// needs one. Launch options can only be set for a whole file.
test.use({
  viewport: { width: 1280, height: 800 },
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
});

test.describe("Table column widths", () => {
  test("a short column stays on one line beside long columns", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/labelled.md", fileContent: LABELLED });
    const label = page.locator(".cm-table-preview td", { hasText: /^Run window \(UTC\)$/ });
    await expect(label).toBeVisible();
    expect(await lineCount(label, "Run window (UTC)")).toBe(1);
  });

  test("a wrapping cell breaks between words, not inside them", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/labelled.md", fileContent: LABELLED });
    const remark = "configuration management review pending approval";
    const cell = page.locator(".cm-table-preview td", { hasText: remark });
    await expect(cell).toBeVisible();
    expect(await lineCount(cell, remark)).toBeGreaterThan(1);
    for (const word of remark.split(" ")) expect(await lineCount(cell, word)).toBe(1);
  });

  test("a table too wide for the editor scrolls inside its own block", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/tmp/wide.md", fileContent: WIDE });
    const preview = page.locator(".cm-table-preview");
    await expect(preview).toBeVisible();

    const widths = await preview.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }));
    expect(widths.scroll).toBeGreaterThan(widths.client);
    // The page around it does not scroll sideways.
    const scroller = page.locator(".live-preview-editor .cm-scroller");
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    // Each token stays whole.
    const cell = page.locator(".cm-table-preview td").first();
    expect(await lineCount(cell, token(1))).toBe(1);
  });

  test("dragging a wide table's scrollbar scrolls it without unfolding it", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/tmp/wide.md", fileContent: WIDE });
    // A styled scrollbar takes up room on every platform; macOS overlays
    // the default one on the content.
    await page.addStyleTag({
      content: `.cm-table-preview::-webkit-scrollbar { height: 14px; }
        .cm-table-preview::-webkit-scrollbar-thumb { background: gray; }`,
    });
    const preview = page.locator(".cm-table-preview");
    await expect
      .poll(() => preview.evaluate((el: HTMLElement) => el.offsetHeight - el.clientHeight))
      .toBe(14);
    const bounds = await box(preview);
    const y = bounds.y + bounds.height - 5;

    await page.mouse.move(bounds.x + 40, y);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 240, y, { steps: 5 });
    await page.mouse.up();

    await expect(preview).toBeVisible();
    expect(await preview.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    // A click on a cell still opens the table's source.
    await page.locator(".cm-table-preview td").first().click();
    await expect(preview).toHaveCount(0);
  });
});
