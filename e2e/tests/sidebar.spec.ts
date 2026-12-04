import { test, expect, FILES_KEY, MOD, openFiles, reloadApp } from "../fixtures";

const FOLDER_FILES = [
  { name: "alpha.md", path: "/notes/alpha.md" },
  { name: "current.md", path: "/notes/current.md" },
];

test.describe("Sidebar", () => {
  test("lists folder files with the current file highlighted", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "# Current\n",
      folderFiles: FOLDER_FILES,
    });
    await openFiles(page);

    const sidebar = page.locator(".sidebar");
    await expect(sidebar.getByRole("button", { name: "alpha.md" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "current.md" })).toHaveClass(/active/);
  });

  test("blank window shows recents only", async ({ page, loadApp }) => {
    await loadApp({
      recentFiles: ["/elsewhere/history.md"],
      folderFiles: FOLDER_FILES,
    });
    await openFiles(page);

    const sidebar = page.locator(".sidebar");
    await expect(sidebar.getByRole("button", { name: "history.md" })).toBeVisible();
    // No file open — the folder section must not render
    await expect(sidebar.getByRole("button", { name: "alpha.md" })).toHaveCount(0);
  });

  test("clicking a file opens it in place", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContents: {
        "/notes/current.md": "# Current\n",
        "/notes/alpha.md": "# Alpha\n",
      },
      folderFiles: FOLDER_FILES,
    });
    await openFiles(page);

    const editor = page.locator(".live-preview-editor .cm-content");
    await expect(editor).toContainText("Current");

    await page.locator(".sidebar").getByRole("button", { name: "alpha.md" }).click();

    await expect(editor).toContainText("Alpha");
  });

  test("dirty buffer + Cancel keeps the current document", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContents: {
        "/notes/current.md": "# Current\n",
        "/notes/alpha.md": "# Alpha\n",
      },
      folderFiles: FOLDER_FILES,
      messageResponse: "Cancel",
    });
    await openFiles(page);

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    await expect(editor).toContainText("edited");

    await page.locator(".sidebar").getByRole("button", { name: "alpha.md" }).click();

    // Cancel → still on the modified current document
    await expect(editor).toContainText("edited");
    await expect(editor).not.toContainText("Alpha");
  });

  test("dirty buffer + Don't Save replaces the document", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContents: {
        "/notes/current.md": "# Current\n",
        "/notes/alpha.md": "# Alpha\n",
      },
      folderFiles: FOLDER_FILES,
      messageResponse: "Don't Save",
    });
    await openFiles(page);

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    await expect(editor).toContainText("edited");

    await page.locator(".sidebar").getByRole("button", { name: "alpha.md" }).click();

    await expect(editor).toContainText("Alpha");
    await expect(editor).not.toContainText("edited");
  });

  test("the Files key toggles Files, in the editor too (#156)", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "# Current\n",
      folderFiles: FOLDER_FILES,
    });

    const sidebar = page.locator(".sidebar");
    await expect(sidebar).toHaveCount(0);
    await page.locator(".live-preview-editor .cm-content").click();

    await page.keyboard.press(FILES_KEY);
    await expect(sidebar).toBeVisible();

    await page.keyboard.press(FILES_KEY);
    await expect(sidebar).toHaveCount(0);
  });

  test("mod+B bolds in the editor and leaves Files alone everywhere (#155, #156)", async ({
    page,
    loadApp,
  }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "hello\n",
      folderFiles: FOLDER_FILES,
    });

    const sidebar = page.locator(".sidebar");
    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press(`${MOD}+b`);

    await expect(editor).toContainText("**hello**");
    await expect(sidebar).toHaveCount(0);

    await editor.blur();
    await page.keyboard.press(`${MOD}+b`);
    await expect(sidebar).toHaveCount(0);
  });

  test("a new window opens Files as the last one left it", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContent: "# Current\n" });
    await openFiles(page);

    await reloadApp(page);
    await expect(page.locator(".sidebar")).toBeVisible();
  });

  test("on-screen button toggles Files", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "# Current\n",
      folderFiles: FOLDER_FILES,
    });

    const sidebar = page.locator(".sidebar");
    const toggle = page.getByRole("button", { name: "Toggle Files" });
    await expect(sidebar).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(sidebar).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await toggle.click();
    await expect(sidebar).toHaveCount(0);
  });
});
