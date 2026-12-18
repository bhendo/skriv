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
    await expect(sidebar.getByRole("treeitem", { name: "alpha.md" })).toBeVisible();
    await expect(sidebar.getByRole("treeitem", { name: "current.md" })).toHaveClass(/active/);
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
    await expect(sidebar.getByRole("treeitem", { name: "alpha.md" })).toHaveCount(0);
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

    await page.locator(".sidebar").getByRole("treeitem", { name: "alpha.md" }).click();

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

    await page.locator(".sidebar").getByRole("treeitem", { name: "alpha.md" }).click();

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

    await page.locator(".sidebar").getByRole("treeitem", { name: "alpha.md" }).click();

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

// #185: Files is a tree. Folders open in place under a root that starts at
// the open file's folder and stays there while files beneath it open.
test.describe("The Files tree", () => {
  const UP = "Show the folder above";
  const REVEAL = "Show the open file";

  test.beforeEach(async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/notes/current.md",
      fileContents: CONTENTS,
      folders: { ...FOLDERS, "/": { folders: [{ name: "notes", path: "/notes" }] } },
    });
    await openFiles(page);
  });

  test("opens a sub-folder in place, and a file there, under the same root", async ({ page }) => {
    const sidebar = page.locator(".sidebar");
    const editor = page.locator(".live-preview-editor .cm-content");
    const drafts = sidebar.getByRole("treeitem", { name: "drafts" });
    await expect(sidebar.getByRole("heading", { name: "notes" })).toBeVisible();
    await expect(drafts).toHaveAttribute("aria-expanded", "false");

    await drafts.click();
    await expect(drafts).toHaveAttribute("aria-expanded", "true");
    // Its files show beneath it, indented, with the folder's own still around
    const idea = sidebar.getByRole("treeitem", { name: "idea.md" });
    await expect(idea).toHaveAttribute("aria-level", "2");
    await expect(sidebar.getByRole("treeitem", { name: "alpha.md" })).toBeVisible();
    // Opening a folder leaves the document alone
    await expect(editor).toContainText("Current");

    await idea.click();
    await expect(editor).toContainText("Idea");
    await expect(idea).toHaveClass(/active/);
    await expect(sidebar.getByRole("heading", { name: "notes" })).toBeVisible();
    await expect(sidebar.getByRole("treeitem", { name: "current.md" })).not.toHaveClass(/active/);

    await drafts.click();
    await expect(idea).toHaveCount(0);
  });

  test("keeps its root and its open folders while Files is closed", async ({ page }) => {
    const sidebar = page.locator(".sidebar");
    await sidebar.getByRole("button", { name: UP }).click();
    await expect(sidebar.getByRole("heading", { name: "/" })).toBeVisible();
    await sidebar.getByRole("treeitem", { name: "drafts" }).click();
    await expect(sidebar.getByRole("treeitem", { name: "idea.md" })).toBeVisible();

    await page.keyboard.press(FILES_KEY);
    await expect(sidebar).toHaveCount(0);
    await page.keyboard.press(FILES_KEY);

    await expect(sidebar.getByRole("heading", { name: "/" })).toBeVisible();
    await expect(sidebar.getByRole("treeitem", { name: "idea.md" })).toBeVisible();
    await expect(sidebar.getByRole("treeitem", { name: "current.md" })).toHaveClass(/active/);
  });

  test("moves the root up to the top, and shows the open file again", async ({ page }) => {
    const sidebar = page.locator(".sidebar");
    const current = sidebar.getByRole("treeitem", { name: "current.md" });

    await sidebar.getByRole("button", { name: UP }).click();
    // The old root is a folder of the new one, open as it was
    const notes = sidebar.getByRole("treeitem", { name: "notes" });
    await expect(notes).toHaveAttribute("aria-expanded", "true");
    await expect(current).toHaveAttribute("aria-level", "2");
    await expect(sidebar.getByRole("button", { name: UP })).toHaveCount(0);

    await notes.click();
    await expect(current).toHaveCount(0);

    await sidebar.getByRole("button", { name: REVEAL }).click();
    await expect(current).toHaveClass(/active/);
  });
});

test.describe("A long folder in the Files tree", () => {
  const MANY = Array.from({ length: 80 }, (_, n) => {
    const name = `note-${String(n).padStart(2, "0")}.md`;
    return { name, path: `/notes/${name}` };
  });
  const LAST = MANY[MANY.length - 1];
  const FIRST = MANY[0];

  test("scrolls to the open file's row, and to the next one opened", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: LAST.path,
      fileContents: { [LAST.path]: "# Last\n", [FIRST.path]: "# First\n" },
      folders: { "/notes": { files: MANY } },
      recentFiles: [FIRST.path],
    });
    await openFiles(page);
    const sidebar = page.locator(".sidebar");

    await expect(sidebar.getByRole("treeitem", { name: LAST.name })).toBeInViewport();
    await expect(sidebar.getByRole("treeitem", { name: FIRST.name })).not.toBeInViewport();

    // Recent sits under the tree; opening from it moves the tree to the file
    await sidebar.getByRole("button", { name: FIRST.name }).click();
    await expect(page.locator(".live-preview-editor .cm-content")).toContainText("First");
    await expect(sidebar.getByRole("treeitem", { name: FIRST.name })).toBeInViewport();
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

  test("stays open while folders open and close (#183)", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/notes/current.md", fileContents: CONTENTS, folders: FOLDERS });

    await page.keyboard.press(FILES_KEY);
    await files(page).getByRole("treeitem", { name: "drafts" }).click();
    await expect(files(page).getByRole("treeitem", { name: "idea.md" })).toBeVisible();
    await expect(files(page)).toHaveClass(/floating/);

    await files(page).getByRole("treeitem", { name: "idea.md" }).click();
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
    await files(page).getByRole("treeitem", { name: "alpha.md" }).click();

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
