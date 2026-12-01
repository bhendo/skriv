import { test, expect } from "../fixtures";
import type { Locator, Page } from "@playwright/test";

// Clicks must put the cursor on the text under the pointer, and keep it
// there when the click folds or unfolds a block widget (#100).

/** Short tables stacked under a mermaid diagram: every block widget sits in
    the rendered region, so any height-map drift accumulates down the page. */
function stackedWidgets(n: number): string {
  let doc = "# Stacked\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n";
  for (let i = 1; i <= n; i++) {
    doc += `| A | B |\n| --- | --- |\n| a${i} | b${i} |\n\nTarget ${i}\n\n`;
  }
  return doc;
}

/** Tables with long cells: the rendered preview is far taller than its raw
    pipe source, so folding or unfolding one reflows everything below it. */
function tallTables(n: number): string {
  let doc = "# Tall\n\n";
  for (let t = 1; t <= n; t++) {
    doc += `Before table ${t}\n\n| ID | Payload |\n| --- | --- |\n`;
    for (let r = 1; r <= 8; r++) {
      const words = Array.from({ length: 60 }, (_, k) => `w${k}`).join(" ");
      doc += `| T${t}R${r} | \`${words}\`<br>\`${words}\` |\n`;
    }
    doc += `\nAfter table ${t}\n\n`;
  }
  return doc;
}

const scroller = (page: Page) => page.locator(".live-preview-editor .cm-scroller");

/** The rendered line holding the DOM caret, which CodeMirror keeps in sync
    with its selection. */
async function caretLine(page: Page) {
  return page.evaluate(() => {
    const node = window.getSelection()?.focusNode;
    const el = node instanceof Element ? node : node?.parentElement;
    const line = el?.closest(".cm-line");
    if (!line) return null;
    const r = line.getBoundingClientRect();
    return { text: line.textContent ?? "", top: r.top, bottom: r.bottom };
  });
}

/** Scroll so `target`'s top sits `y` px below the scroller's top edge.
    CodeMirror only renders lines near the viewport, so scroll down until
    the target exists first. */
async function placeAt(page: Page, target: Locator, y: number) {
  for (let i = 0; i < 40 && (await target.count()) === 0; i++) {
    await scroller(page).evaluate(
      (el) => new Promise((r) => requestAnimationFrame(() => r((el.scrollTop += 400))))
    );
  }
  // CodeMirror re-renders lines (and corrects its scroll anchor) while it
  // measures newly drawn blocks, so never hold an element handle across a
  // scroll: re-resolve the target each pass until it has settled at y, or
  // stopped moving because the scroll is clamped at the document's end.
  let last = NaN;
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      if (!box) return false;
      const delta = box.y - (await scroller(page).boundingBox())!.y - y;
      if (Math.abs(delta) < 1 || Math.abs(delta - last) < 1) return true;
      last = delta;
      await scroller(page).evaluate(
        (el, d) => new Promise((r) => requestAnimationFrame(() => r((el.scrollTop += d)))),
        delta
      );
      return false;
    })
    .toBe(true);
}

async function clickNearTop(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const point = { x: box.x + 12, y: box.y + 8 };
  await page.mouse.click(point.x, point.y);
  return point;
}

async function expectCaretUnder(page: Page, y: number, text: RegExp) {
  await expect.poll(async () => (await caretLine(page))?.text).toMatch(text);
  await expect
    .poll(async () => {
      const line = await caretLine(page);
      return !!line && line.top <= y && y <= line.bottom;
    })
    .toBe(true);
}

test.describe("Click position", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("clicks below table and mermaid previews land on the clicked line", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/tmp/stacked.md", fileContent: stackedWidgets(6) });
    await expect(page.locator(".mermaid-svg-wrapper svg")).toBeVisible({ timeout: 10_000 });

    // Each preview's vertical spacing must be inside its measured box: a
    // margin drifts CodeMirror's height map ~1.6em per widget, sending
    // clicks lines away from the pointer.
    for (const i of [2, 4, 6]) {
      const target = page.locator(".cm-line", { hasText: new RegExp(`^Target ${i}$`) });
      await placeAt(page, target, 400);
      const { y } = await clickNearTop(page, target);
      await expectCaretUnder(page, y, new RegExp(`^Target ${i}$`));
    }
  });

  test("clicking a table cell puts the cursor in that row, under the pointer", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/tmp/tall.md", fileContent: tallTables(2) });
    // Row 7 near the top of the viewport puts the table's header above it,
    // offscreen: the cursor must not jump there.
    const cell = page.locator(".cm-table-preview td", { hasText: /^T1R7$/ });
    await placeAt(page, cell, 200);
    const { y } = await clickNearTop(page, cell);

    await expectCaretUnder(page, y, /^\| T1R7 \|/);
  });

  test("clicking below an open table keeps the clicked line under the pointer", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/tmp/tall.md", fileContent: tallTables(2) });
    // Enter table 1 by keyboard (independent of table click mapping),
    // unfolding it to raw pipe source.
    await clickNearTop(page, page.locator(".cm-line", { hasText: /^Before table 1$/ }));
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await caretLine(page))?.text).toMatch(/^\|/);
    await expect(page.locator(".cm-line", { hasText: /^\| T1R1 \|/ })).toHaveCount(1);

    // Leaving the table refolds it into a much taller preview; the paragraph
    // clicked below it must not be pushed away.
    const after = page.locator(".cm-line", { hasText: /^After table 1$/ });
    await placeAt(page, after, 600);
    const { y } = await clickNearTop(page, after);

    await expectCaretUnder(page, y, /^After table 1$/);
    await expect(page.locator(".cm-line", { hasText: /^\| T1R1 \|/ })).toHaveCount(0); // refolded
  });

  test("a click that folds nothing does not scroll", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/tall.md", fileContent: tallTables(2) });
    const before = page.locator(".cm-line", { hasText: /^Before table 2$/ });
    await placeAt(page, before, 300);
    const scrollTop = await scroller(page).evaluate((el) => el.scrollTop);

    const { y } = await clickNearTop(page, before);
    await expectCaretUnder(page, y, /^Before table 2$/);
    expect(await scroller(page).evaluate((el) => el.scrollTop)).toBe(scrollTop);
  });
});
