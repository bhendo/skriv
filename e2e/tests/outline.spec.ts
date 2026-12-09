import type { Locator, Page } from "@playwright/test";
import { test, expect, MOD, box, longDoc, headingLine, closeOutline, reloadApp } from "../fixtures";

const SHORT_DOC = "# One\n\nIntro text\n\n## Two\n\nMore text\n\n### Three\n";

/** Scroll the document to its end, as a scrollbar drag would. */
async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scroller = document.querySelector(".cm-scroller");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  });
}

/** How far the document has scrolled. */
function docScrollTop(page: Page): Promise<number> {
  return page.locator(".live-preview-editor .cm-scroller").evaluate((el) => el.scrollTop);
}

/** How far `list` has left to scroll down: under a pixel at its end. */
function roomBelow(list: Locator): Promise<number> {
  return list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
}

/** Longer than WHEEL_GESTURE_GAP_MS: the next wheel starts a new gesture. */
const PAST_GESTURE = 600;

test.describe("Outline", () => {
  // Wide enough that the list fits in the margin, source mode's gutter and
  // all; narrower, the ticks stand in for it (#164, below).
  test.use({ viewport: { width: 1600, height: 720 } });

  test("leaves out the single title and indents from the highest level left", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });

    const items = page.locator(".outline-item");
    await expect(items).toHaveText(["Two", "Three"]);
    await expect(items.nth(0)).toHaveCSS("padding-left", "12px");
    await expect(items.nth(1)).toHaveCSS("padding-left", "24px");
  });

  test("clicking a heading scrolls it into view, repeatedly", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });

    await page.locator(".outline-item", { hasText: "Section 7" }).click();
    await expect(
      page.locator(".live-preview-editor .cm-line", { hasText: headingLine(7) })
    ).toBeInViewport();

    await page.locator(".outline-item", { hasText: "Section 2" }).click();
    await expect(
      page.locator(".live-preview-editor .cm-line", { hasText: headingLine(2) })
    ).toBeInViewport();

    await page.locator(".outline-item", { hasText: "Section 7" }).click();
    await expect(
      page.locator(".live-preview-editor .cm-line", { hasText: headingLine(7) })
    ).toBeInViewport();
  });

  test("updates as headings are typed", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    await expect(page.locator(".outline-item")).toHaveCount(2);

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    // Select-all then ArrowRight: cross-platform jump to the end of the doc
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("\n## Brand New");

    await expect(page.locator(".outline-item", { hasText: "Brand New" })).toBeVisible();
    await expect(page.locator(".outline-item")).toHaveCount(3);
  });

  test("works in source mode", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(6) });

    await page.keyboard.press(`${MOD}+/`);
    await expect(page.locator(".source-editor .cm-content")).toBeVisible();

    await expect(page.locator(".outline-item")).toHaveCount(6);
    await page.locator(".outline-item", { hasText: "Section 5" }).click();
    await expect(
      page.locator(".source-editor .cm-line", { hasText: headingLine(5) })
    ).toBeInViewport();
  });

  test("scroll-spy highlights the section in view", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });

    const active = page.locator(".outline-item[aria-current='true']");

    // Top of the document → first section
    await expect(active).toHaveText("Section 1");

    // Clicking a heading scrolls to it; the resulting scroll drives the highlight
    await page.locator(".outline-item", { hasText: "Section 5" }).click();
    await expect(active).toHaveText("Section 5");

    // Bottom of the document → last section, even if too short to reach the top
    await scrollToEnd(page);
    await expect(active).toHaveText("Section 8");
  });

  test("scroll-spy follows the new editor after a source-mode toggle", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    const active = page.locator(".outline-item[aria-current='true']");
    await expect(active).toHaveText("Section 1");

    await page.keyboard.press(`${MOD}+/`);
    await expect(page.locator(".source-editor .cm-content")).toBeVisible();

    // A wheel, not a scrollTop write: the new editor holds its carried-over
    // scroll position for a few frames, and only user input ends that hold.
    await page.locator(".source-editor .cm-scroller").hover();
    await page.mouse.wheel(0, 100_000);
    await expect(active).toHaveText("Section 8");
  });

  test("a long outline scrolls to keep the current heading in view", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(60) });
    const list = page.locator(".outline-list");
    await expect(list).toHaveJSProperty("scrollTop", 0);

    await scrollToEnd(page);

    const active = page.locator(".outline-item[aria-current='true']");
    await expect(active).toHaveText("Section 60");
    await expect(active).toBeInViewport();
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  // #167: the outline sits outside the scroller, so nothing chains a wheel
  // from it to the document; useWheelForward passes one on.
  test("a wheel over a short list scrolls the document, taken from the browser", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    // On window, after the outline's listener. Left to the browser too, the
    // wheel would bounce the whole window in WebKit on macOS.
    const taken = page.evaluate(
      () =>
        new Promise<boolean>((resolve) =>
          window.addEventListener("wheel", (e) => resolve(e.defaultPrevented), { once: true })
        )
    );

    await page.locator(".outline-item", { hasText: "Section 4" }).hover();
    await page.mouse.wheel(0, 800);

    await expect.poll(() => docScrollTop(page)).toBeGreaterThan(0);
    expect(await taken).toBe(true);
  });

  test("a wheel over a long list scrolls the list, then the document once it can't", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(60) });
    const list = page.locator(".outline-list");

    await list.hover();
    await page.mouse.wheel(0, 100_000);
    await expect.poll(() => roomBelow(list)).toBeLessThan(1);
    expect(await docScrollTop(page)).toBe(0);

    await page.waitForTimeout(PAST_GESTURE);
    await page.mouse.wheel(0, 800);
    await expect.poll(() => docScrollTop(page)).toBeGreaterThan(0);
  });

  // The outline's wheel listener isn't passive, so the browser waits on it
  // before scrolling; that wait must stay off the document's own wheels.
  test("a wheel over the text doesn't wait on the outline's listener", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    // Listening from here on: the hover's own calls into the page come after
    const cancelable = page.evaluate(
      () =>
        new Promise<boolean>((resolve) =>
          document.addEventListener("wheel", (e) => resolve(e.cancelable), {
            capture: true,
            once: true,
          })
        )
    );

    await page.locator(".live-preview-editor .cm-line").nth(3).hover();
    await page.mouse.wheel(0, 300);

    // Cancelable: the browser held the scroll for a listener that could prevent it
    expect(await cancelable).toBe(false);
  });

  test("stays put while the document scrolls", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    const items = page.locator(".outline-item");
    await expect(items).toHaveCount(8);
    const before = await items.first().boundingBox();

    await page.locator(".outline-item", { hasText: "Section 6" }).click();
    await expect(page.locator(".outline-item[aria-current='true']")).toHaveText("Section 6");

    expect(await items.first().boundingBox()).toEqual(before);
  });

  test("mod+shift+L toggles the outline on and off, leaving Files alone", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });

    const outline = page.locator(".outline");
    const files = page.locator(".sidebar");
    await expect(outline).toBeVisible();
    await expect(files).toHaveCount(0);

    await page.keyboard.press(`${MOD}+Shift+l`);
    await expect(outline).toHaveCount(0);
    await expect(files).toHaveCount(0);

    await page.keyboard.press(`${MOD}+Shift+l`);
    await expect(outline).toBeVisible();
    await expect(files).toHaveCount(0);
  });

  test("the top-right button toggles the outline", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    const toggle = page.getByRole("button", { name: "Toggle Outline" });
    await expect(page.locator(".outline")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect(page.locator(".outline")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(page.locator(".outline")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  test("a new window opens the outline as the last one left it", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    await closeOutline(page);

    await reloadApp(page);
    await expect(page.locator(".outline")).toHaveCount(0);

    await page.getByRole("button", { name: "Toggle Outline" }).click();
    await reloadApp(page);
    await expect(page.locator(".outline-item")).toHaveText(["Two", "Three"]);
  });

  test("empty document shows the no-headings state", async ({ page, loadApp }) => {
    await loadApp();

    await expect(page.locator(".outline").getByText("No headings")).toBeVisible();
  });
});

// #164: where the margin can't hold the list, ticks stand in for it, and
// the list opens over the text from them.
test.describe("Outline as ticks", () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  // Longer than the card's hover delays: PEEK_OPEN_MS and PEEK_CLOSE_MS
  const PAST_DELAYS = 500;
  const DOC = longDoc(8);
  const card = (page: Page) => page.locator(".outline-card");
  const rail = (page: Page) => page.getByRole("button", { name: "Outline", exact: true });

  test("show a tick per entry, following the current heading", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    const ticks = page.locator(".outline-tick");
    await expect(ticks).toHaveCount(8);
    await expect(ticks.nth(0)).toHaveClass(/active/);

    await scrollToEnd(page);
    await expect(ticks.nth(7)).toHaveClass(/active/);
  });

  test("open the list over the text while the pointer rests on them", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await rail(page).hover();
    await expect(card(page)).toBeVisible();
    await expect(card(page).locator(".outline-item")).toHaveCount(8);

    // Off onto the text: it closes
    await page.mouse.move(400, 400);
    await expect(card(page)).toHaveCount(0);
  });

  test("pin the list on a click; picking a heading jumps there and closes it", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await rail(page).click();
    await page.mouse.move(400, 400);
    await page.waitForTimeout(PAST_DELAYS);
    await expect(card(page)).toBeVisible();

    await card(page).locator(".outline-item", { hasText: "Section 6" }).click();
    await expect(
      page.locator(".live-preview-editor .cm-line", { hasText: headingLine(6) })
    ).toBeInViewport();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator(".live-preview-editor .cm-content")).toBeFocused();
  });

  test("Escape closes a pinned list and gives the editor its focus back", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();

    await rail(page).click();
    await expect(card(page).locator(".outline-item[aria-current='true']")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(card(page).locator(".outline-item").nth(1)).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(editor).toBeFocused();
  });

  test("a press elsewhere closes a pinned list", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await rail(page).click();
    await expect(card(page)).toBeVisible();
    await page.mouse.click(400, 400);
    await expect(card(page)).toHaveCount(0);
  });

  test("a wheel over them scrolls the document, without opening the list", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    const { x, y, width, height } = await box(rail(page));

    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.wheel(0, 800);
    await expect.poll(() => docScrollTop(page)).toBeGreaterThan(0);

    await page.waitForTimeout(PAST_DELAYS);
    await expect(card(page)).toHaveCount(0);
  });

  test("a wheel over the card's short list scrolls the document under it", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await rail(page).click();
    await card(page).locator(".outline-item", { hasText: "Section 4" }).hover();
    await page.mouse.wheel(0, 800);

    await expect.poll(() => docScrollTop(page)).toBeGreaterThan(0);
    await expect(card(page)).toBeVisible();
  });

  test("a wheel over the card's long list scrolls the list, not the document under it", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(60) });
    const list = card(page).locator(".outline-list");

    await rail(page).click();
    await list.hover();
    // To the list's end and past it, all in one gesture
    await page.mouse.wheel(0, 100_000);

    await expect.poll(() => roomBelow(list)).toBeLessThan(1);
    expect(await docScrollTop(page)).toBe(0);
  });
});
