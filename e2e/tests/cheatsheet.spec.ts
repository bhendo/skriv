import { test, expect, emitEvent } from "../fixtures";

test.describe("Shortcut cheatsheet", () => {
  test("Help ▸ Keyboard Shortcuts opens the cheatsheet and Escape closes it", async ({
    page,
    loadApp,
  }) => {
    await loadApp({ openedFile: "/notes/doc.md", fileContent: "Hello.\n" });

    const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(dialog).toHaveCount(0);

    await emitEvent(page, "menu-keyboard-shortcuts");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Save");
    await expect(dialog).toContainText("Bold");

    // Choosing the menu item again leaves it open
    await emitEvent(page, "menu-keyboard-shortcuts");
    await expect(dialog).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
