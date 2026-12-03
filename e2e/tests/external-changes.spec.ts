import { test, expect, changeFileOnDisk, disableAutoSave } from "../fixtures";

const PATH = "/tmp/doc.md";

test.describe("Changes made outside the app", () => {
  test("a clean document reloads in place", async ({ page, loadApp }) => {
    await loadApp({ openedFile: PATH, fileContent: "Original text\n" });
    const editor = page.locator(".cm-content");
    await expect(editor).toContainText("Original text");

    await changeFileOnDisk(page, PATH, "Changed elsewhere\n");
    await expect(editor).toContainText("Changed elsewhere");
    await expect(page.getByText("File changed on disk.")).toHaveCount(0);
  });

  test.describe("with unsaved edits", () => {
    test.beforeEach(async ({ page, loadApp }) => {
      await disableAutoSave(page); // so the edit stays unsaved
      await loadApp({ openedFile: PATH, fileContent: "Original text\n" });
      await page.locator(".cm-line", { hasText: "Original text" }).click();
      await page.keyboard.press("End");
      await page.keyboard.type(" plus my edit");

      await changeFileOnDisk(page, PATH, "Changed elsewhere\n");
      await expect(page.getByText("File changed on disk.")).toBeVisible();
      await expect(page.locator(".cm-content")).toContainText("plus my edit");
    });

    test("Reload takes the version on disk", async ({ page }) => {
      await page.getByRole("button", { name: "Reload" }).click();
      await expect(page.locator(".cm-content")).toContainText("Changed elsewhere");
      await expect(page.getByText("File changed on disk.")).toHaveCount(0);
    });

    test("dismissing keeps the edits", async ({ page }) => {
      await page.getByRole("button", { name: "Dismiss" }).click();
      await expect(page.getByText("File changed on disk.")).toHaveCount(0);
      await expect(page.locator(".cm-content")).toContainText("plus my edit");
    });
  });
});
