import { test, expect, MOD, getOpenedUrls } from "../fixtures";

const LINKS_DOC = `# Links

Read [the docs](https://docs.test/page) first.

Bare https://bare.test here.

Relative [notes](notes.md) link.

| Site | Link |
| --- | --- |
| A | [home](https://table.test) |
`;

// Cmd-click opens links (Ctrl-click off macOS); a plain click edits them (#127).
test.describe("Opening links", () => {
  test.beforeEach(async ({ loadApp }) => {
    await loadApp({ openedFile: "/tmp/links.md", fileContent: LINKS_DOC });
  });

  test("Mod-click on a rendered link opens it without moving the cursor", async ({ page }) => {
    const link = page.locator(".cm-rendered-link", { hasText: "the docs" });
    await link.click({ modifiers: [MOD] });

    await expect.poll(() => getOpenedUrls(page)).toEqual(["https://docs.test/page"]);
    await expect(link).toBeVisible();
  });

  test("a plain click on a rendered link reveals its source instead", async ({ page }) => {
    await page.locator(".cm-rendered-link", { hasText: "the docs" }).click();

    await expect(page.locator(".cm-content")).toContainText("[the docs](https://docs.test/page)");
    expect(await getOpenedUrls(page)).toEqual([]);
  });

  test("Mod-click opens a bare URL but not a relative link", async ({ page }) => {
    await page.locator(".cm-rendered-link", { hasText: "notes" }).click({ modifiers: [MOD] });
    await page.locator(".cm-url", { hasText: "https://bare.test" }).click({ modifiers: [MOD] });

    await expect.poll(() => getOpenedUrls(page)).toEqual(["https://bare.test"]);
  });

  test("Mod-click on a table link opens it; a plain click edits the table", async ({ page }) => {
    const link = page.locator(".cm-table-preview .cm-table-link", { hasText: "home" });
    await link.click({ modifiers: [MOD] });

    await expect.poll(() => getOpenedUrls(page)).toEqual(["https://table.test"]);
    await expect(page.locator(".cm-table-preview")).toBeVisible();

    await link.click();
    await expect(page.locator(".cm-table-preview")).toHaveCount(0);
    expect(await getOpenedUrls(page)).toEqual(["https://table.test"]);
  });

  test("links and URLs show a pointer only while the modifier is held", async ({ page }) => {
    const link = page.locator(".cm-rendered-link", { hasText: "the docs" });
    const bare = page.locator(".cm-url", { hasText: "https://bare.test" });
    const cursors = async () => [
      await link.evaluate((el) => getComputedStyle(el).cursor),
      await bare.evaluate((el) => getComputedStyle(el).cursor),
    ];

    // Focused editor, pointer still: keydown and keyup toggle it.
    await page.locator(".cm-line").first().click();
    await link.hover();
    await expect.poll(cursors).toEqual(["text", "text"]);
    await page.keyboard.down(MOD);
    await expect.poll(cursors).toEqual(["pointer", "pointer"]);
    await page.keyboard.up(MOD);
    await expect.poll(cursors).toEqual(["text", "text"]);

    // Unfocused editor: the key press doesn't reach it, so hovering does.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.down(MOD);
    await bare.hover();
    await expect.poll(cursors).toEqual(["pointer", "pointer"]);
    await page.keyboard.up(MOD);
  });
});
