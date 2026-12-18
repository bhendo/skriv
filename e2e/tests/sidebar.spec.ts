import type { Page } from "@playwright/test";
import {
  test,
  expect,
  FILES_KEY,
  MOD,
  openFiles,
  reloadApp,
  textBox,
  type TauriMockConfig,
} from "../fixtures";

const FOLDERS: TauriMockConfig["folders"] = {
  "/notes": {
    folders: [{ name: "drafts", path: "/notes/drafts" }],
    files: [
      { name: "alpha.md", path: "/notes/alpha.md" },
      { name: "current.md", path: "/notes/current.md" },
    ],
  },
  "/notes/drafts": { files: [{ name: "idea.md", path: "/notes/drafts/idea.md" }] },
};

const CONTENTS = {
  "/notes/current.md": "# Current\n",
  "/notes/alpha.md": "# Alpha\n",
  "/notes/drafts/idea.md": "# Idea\n",
};

test.describe("Sidebar", () => {
  test("lists folder files with the current file highlighted", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "# Current\n",
      folders: FOLDERS,
    });
    await openFiles(page);

    const sidebar = page.locator(".sidebar");
    await expect(sidebar.getByRole("button", { name: "alpha.md" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "current.md" })).toHaveClass(/active/);
  });

  test("blank window shows recents only", async ({ page, loadApp }) => {
    await loadApp({
      recentFiles: ["/elsewhere/history.md"],
      folders: FOLDERS,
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
      folders: FOLDERS,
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
      folders: FOLDERS,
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
      folders: FOLDERS,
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
      folders: FOLDERS,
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
      folders: FOLDERS,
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
      folders: FOLDERS,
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

// #183: Files browses folders from the open file's, one level at a time,
// without changing the document until a file is clicked.
test.describe("Browsing folders in Files", () => {
  const BACK = "Show the open file’s folder";

  test.beforeEach(async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContents: CONTENTS, folders: FOLDERS });
    await openFiles(page);
  });

  test("goes into a sub-folder, opens a file there in place, and comes back up", async ({
    page,
  }) => {
    const sidebar = page.locator(".sidebar");
    const editor = page.locator(".live-preview-editor .cm-content");
    await expect(sidebar.getByRole("heading", { name: "notes" })).toBeVisible();

    await sidebar.getByRole("button", { name: "drafts/" }).click();
    await expect(sidebar.getByRole("heading", { name: "drafts" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "alpha.md" })).toHaveCount(0);
    // Browsing alone leaves the document, and offers the way back to it
    await expect(editor).toContainText("Current");
    await expect(sidebar.getByRole("button", { name: BACK })).toBeVisible();

    await sidebar.getByRole("button", { name: "idea.md" }).click();
    await expect(editor).toContainText("Idea");
    // The list stays in the folder, which is now the open file's
    await expect(sidebar.getByRole("button", { name: "idea.md" })).toHaveClass(/active/);
    await expect(sidebar.getByRole("button", { name: BACK })).toHaveCount(0);

    await sidebar.getByRole("button", { name: "↑ Up" }).click();
    await expect(sidebar.getByRole("button", { name: "alpha.md" })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "current.md" })).not.toHaveClass(/active/);

    await sidebar.getByRole("button", { name: BACK }).click();
    await expect(sidebar.getByRole("button", { name: "idea.md" })).toHaveClass(/active/);
  });

  test("starts at the open file's folder again each time Files opens", async ({ page }) => {
    const sidebar = page.locator(".sidebar");
    await sidebar.getByRole("button", { name: "drafts/" }).click();
    await expect(sidebar.getByRole("button", { name: "idea.md" })).toBeVisible();

    await page.keyboard.press(FILES_KEY);
    await expect(sidebar).toHaveCount(0);
    await page.keyboard.press(FILES_KEY);

    await expect(sidebar.getByRole("button", { name: "current.md" })).toHaveClass(/active/);
  });
});

// #164: where the window can't hold Files beside the full text column,
// Files floats over the text for the moment instead of narrowing it.
test.describe("Files over the text", () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  const files = (page: Page) => page.locator(".sidebar");
  const toggle = (page: Page) => page.getByRole("button", { name: "Toggle Files" });

  test("floats over the text, leaving the column where it was", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContent: "# Current\n",
      folders: FOLDERS,
    });
    const before = await textBox(page);

    await toggle(page).click();
    await expect(files(page)).toHaveClass(/floating/);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    expect(await textBox(page)).toEqual(before);

    // The button closes it too
    await toggle(page).click();
    await expect(files(page)).toHaveCount(0);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("stays open while browsing folders (#183)", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContents: CONTENTS, folders: FOLDERS });

    await page.keyboard.press(FILES_KEY);
    await files(page).getByRole("button", { name: "drafts/" }).click();
    await expect(files(page).getByRole("button", { name: "idea.md" })).toBeVisible();
    await expect(files(page)).toHaveClass(/floating/);

    await files(page).getByRole("button", { name: "idea.md" }).click();
    await expect(page.locator(".live-preview-editor .cm-content")).toContainText("Idea");
    await expect(files(page)).toHaveCount(0);
  });

  test("closes once a file is opened", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContents: {
        "/notes/current.md": "# Current\n",
        "/notes/alpha.md": "# Alpha\n",
      },
      folders: FOLDERS,
    });

    await page.keyboard.press(FILES_KEY);
    await files(page).getByRole("button", { name: "alpha.md" }).click();

    await expect(page.locator(".live-preview-editor .cm-content")).toContainText("Alpha");
    await expect(files(page)).toHaveCount(0);
  });

  test("closes on Escape and on a press elsewhere", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContent: "# Current\n" });

    await openFiles(page);
    await page.keyboard.press("Escape");
    await expect(files(page)).toHaveCount(0);

    await openFiles(page);
    await page.mouse.click(700, 400);
    await expect(files(page)).toHaveCount(0);
  });

  test("isn't remembered for the next window", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContent: "# Current\n" });
    await toggle(page).click();
    await expect(files(page)).toHaveClass(/floating/);

    // Wide enough to dock, had it been stored open
    await page.setViewportSize({ width: 1280, height: 800 });
    await reloadApp(page);
    await expect(files(page)).toHaveCount(0);
  });

  test("a docked Files steps aside in a narrower window and comes back", async ({
    page,
    loadApp,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await loadApp({ openedFile: "/notes/current.md", fileContent: "# Current\n" });
    await openFiles(page);

    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(files(page)).toHaveCount(0);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    await toggle(page).click();
    await expect(files(page)).toHaveClass(/floating/);

    // Wider again: docked as stored, and the floating Files is gone
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(files(page)).not.toHaveClass(/floating/);
    await expect(files(page)).toHaveCount(1);
  });
});
