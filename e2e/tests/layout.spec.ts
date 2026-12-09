import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect, MOD, box, closeOutline, longDoc, openFiles, textBox } from "../fixtures";

// #164: neither panel narrows or moves the text column. Its width comes
// from the window (#11); the outline sits in the right margin where it fits
// there and as ticks where it doesn't; Files docks where the window holds it
// beside the full column and floats over the text where it doesn't.

const DOC = longDoc(5);

/** The text's width, and how far its center sits from the editor area's. */
async function column(page: Page) {
  const area = await box(page.locator(".editor-area"));
  const text = await textBox(page);
  return {
    width: Math.round(text.width),
    offCenter: Math.abs(text.x + text.width / 2 - (area.x + area.width / 2)),
  };
}

const list = (page: Page) => page.locator(".outline");
const ticks = (page: Page) => page.locator(".outline-rail");

/** The width the app opens a window at, read from where build_window sets it. */
function newWindowWidth(): number {
  const rust = readFileSync(
    new URL("../../src-tauri/src/window_manager.rs", import.meta.url),
    "utf8"
  );
  const match = rust.match(/const NEW_WINDOW_WIDTH: f64 = (\d+)\.0;/);
  if (!match) throw new Error("NEW_WINDOW_WIDTH not found in window_manager.rs");
  return Number(match[1]);
}

test.describe("Text column", () => {
  for (const [window, width] of [
    [1200, 860],
    [1440, 1024],
    [1920, 1200],
  ]) {
    test(`stays centered at ${width} px in a ${window} px window, the outline open or not`, async ({
      page,
      loadApp,
    }) => {
      await page.setViewportSize({ width: window, height: 800 });
      await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
      await expect(list(page).or(ticks(page))).toBeVisible();

      const open = await column(page);
      expect(open.width).toBe(width);
      expect(open.offCenter).toBeLessThan(1);

      const text = await textBox(page);
      await closeOutline(page);
      expect(await textBox(page)).toEqual(text);
    });
  }

  test("keeps its width beside docked Files, centered in what's left", async ({
    page,
    loadApp,
  }) => {
    await page.setViewportSize({ width: 1600, height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await openFiles(page);
    await expect(page.locator(".sidebar")).not.toHaveClass(/floating/);
    // Sized from the area beside Files (#156), this was 860 px
    const { width, offCenter } = await column(page);
    expect(width).toBe(1024);
    expect(offCenter).toBeLessThan(1);
  });

  test("narrows its side padding in a small area", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 700, height: 700 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    const content = page.locator(".live-preview-editor .cm-content");
    await expect(content).toHaveCSS("padding-left", "60px");

    await page.setViewportSize({ width: 600, height: 700 });
    await expect(content).toHaveCSS("padding-left", "28px");
  });
});

test.describe("Outline placement", () => {
  test("sits in a wide margin at its full width, clear of the text", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 1920, height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    await expect(list(page)).toBeVisible();
    const outline = await box(list(page));
    const text = await textBox(page);

    expect(outline.x + outline.width).toBeCloseTo(1920 - 16, 0);
    expect(outline.width).toBeCloseTo(200, 0);
    expect(outline.x - (text.x + text.width)).toBeGreaterThanOrEqual(32);
    await expect(ticks(page)).toHaveCount(0);
  });

  test("narrows to fit a smaller margin", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    await expect(list(page)).toBeVisible();
    const outline = await box(list(page));
    const text = await textBox(page);

    expect(outline.width).toBeGreaterThanOrEqual(150);
    expect(outline.width).toBeLessThan(200);
    expect(outline.x - (text.x + text.width)).toBeGreaterThanOrEqual(32);
  });

  test("gives way to ticks clear of the text where the margin can't hold it", async ({
    page,
    loadApp,
  }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await expect(ticks(page)).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    const rail = await box(ticks(page));
    const text = await textBox(page);
    expect(rail.x).toBeGreaterThan(text.x + text.width);
  });

  // #166: a new window, which opens with the outline and without Files
  // (#162), shows the list there; docking Files takes that margin back.
  test("shows in a new window's margin, and turns to ticks when Files docks", async ({
    page,
    loadApp,
  }) => {
    await page.setViewportSize({ width: newWindowWidth(), height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
    await expect(list(page)).toBeVisible();
    await expect(ticks(page)).toHaveCount(0);

    await openFiles(page);
    await expect(ticks(page)).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });

  test("measures source mode's text, gutter and all", async ({ page, loadApp }) => {
    await page.setViewportSize({ width: 1920, height: 800 });
    await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });

    await page.keyboard.press(`${MOD}+/`);
    await expect(page.locator(".source-editor .cm-content")).toBeVisible();
    const outline = await box(list(page));
    const content = await box(page.locator(".source-editor .cm-content"));

    // The content box's right edge, less its 60 px side padding
    expect(outline.x - (content.x + content.width - 60)).toBeGreaterThanOrEqual(32);
  });
});

test("the search bar clears the outline button", async ({ page, loadApp }) => {
  await loadApp({ openedFile: "/notes/doc.md", fileContent: DOC });
  await page.keyboard.press(`${MOD}+f`);

  const search = await box(page.locator(".search-bar"));
  const toggle = await box(page.getByRole("button", { name: "Toggle Outline" }));

  expect(search.x + search.width).toBeLessThanOrEqual(toggle.x);
});
