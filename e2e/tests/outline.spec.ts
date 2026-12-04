import { test, expect, MOD, longDoc, headingLine, openOutline, reloadApp } from "../fixtures";

const SHORT_DOC = "# One\n\nIntro text\n\n## Two\n\nMore text\n\n### Three\n";

test.describe("Outline", () => {
  test("leaves out the single title and indents from the highest level left", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    await openOutline(page);

    const items = page.locator(".outline-item");
    await expect(items).toHaveText(["Two", "Three"]);
    await expect(items.nth(0)).toHaveCSS("padding-left", "12px");
    await expect(items.nth(1)).toHaveCSS("padding-left", "24px");
  });

  test("clicking a heading scrolls it into view, repeatedly", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    await openOutline(page);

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
    await openOutline(page);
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
    await openOutline(page);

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
    await openOutline(page);

    const active = page.locator(".outline-item[aria-current='true']");

    // Top of the document → first section
    await expect(active).toHaveText("Section 1");

    // Clicking a heading scrolls to it; the resulting scroll drives the highlight
    await page.locator(".outline-item", { hasText: "Section 5" }).click();
    await expect(active).toHaveText("Section 5");

    // Bottom of the document → last section, even if too short to reach the top
    await page.evaluate(() => {
      const scroller = document.querySelector(".cm-scroller");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await expect(active).toHaveText("Section 8");
  });

  test("scroll-spy follows the new editor after a source-mode toggle", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    await openOutline(page);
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
    await openOutline(page);
    const list = page.locator(".outline-list");
    await expect(list).toHaveJSProperty("scrollTop", 0);

    await page.evaluate(() => {
      const scroller = document.querySelector(".cm-scroller");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });

    const active = page.locator(".outline-item[aria-current='true']");
    await expect(active).toHaveText("Section 60");
    await expect(active).toBeInViewport();
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });

  test("stays put while the document scrolls", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: longDoc(8) });
    await openOutline(page);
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
    await expect(outline).toHaveCount(0);
    await expect(files).toBeVisible();

    await page.keyboard.press(`${MOD}+Shift+l`);
    await expect(outline).toBeVisible();
    await expect(files).toBeVisible();

    await page.keyboard.press(`${MOD}+Shift+l`);
    await expect(outline).toHaveCount(0);
    await expect(files).toBeVisible();
  });

  test("the top-right button toggles the outline", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    const toggle = page.getByRole("button", { name: "Toggle Outline" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(page.locator(".outline")).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect(page.locator(".outline")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  test("a new window opens the outline as the last one left it", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: SHORT_DOC });
    await openOutline(page);

    await reloadApp(page);
    await expect(page.locator(".outline-item")).toHaveText(["Two", "Three"]);

    await page.getByRole("button", { name: "Toggle Outline" }).click();
    await reloadApp(page);
    await expect(page.locator(".outline")).toHaveCount(0);
  });

  test("empty document shows the no-headings state", async ({ page, loadApp }) => {
    await loadApp();
    await openOutline(page);

    await expect(page.locator(".outline").getByText("No headings")).toBeVisible();
  });
});
