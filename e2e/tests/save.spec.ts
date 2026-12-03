import {
  test,
  expect,
  MOD,
  disableAutoSave,
  getDialogs,
  getMockWrites,
  windowClosed,
} from "../fixtures";

test.describe("Save keyboard shortcuts", () => {
  test("Cmd+S triggers write_file with editor content", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: "Hello world\n",
    });

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();

    await page.keyboard.press("End");
    await page.keyboard.type(" extra text");
    await expect(editor).toContainText("extra text");

    await page.keyboard.press(`${MOD}+s`);

    // Wait for the write to land
    await expect
      .poll(() => getMockWrites(page).then((w) => w.length), {
        timeout: 5_000,
      })
      .toBeGreaterThan(0);

    const writes = await getMockWrites(page);
    const lastWrite = writes[writes.length - 1];
    expect(lastWrite.path).toBe("/tmp/test.md");
    expect(lastWrite.content).toContain("extra text");
  });

  test("Cmd+S with no file open does not crash", async ({ page, loadApp }) => {
    await loadApp();

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();

    await page.keyboard.type("some text");
    await expect(editor).toContainText("some text");

    // Triggers Save As — dialog mock returns null (cancelled)
    await page.keyboard.press(`${MOD}+s`);

    const writes = await getMockWrites(page);
    expect(writes).toHaveLength(0);

    await expect(editor).toBeVisible();
    await page.keyboard.type(" still works");
    await expect(editor).toContainText("still works");
  });
});

test.describe("File dialogs start at the open document (#134)", () => {
  test("Save As starts at the file, Open in its folder", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/Users/test/notes/a.md", fileContent: "# A\n" });
    await page.locator(".live-preview-editor .cm-content").click();

    await page.keyboard.press(`${MOD}+Shift+s`);
    await page.keyboard.press(`${MOD}+o`);

    await expect
      .poll(() => getDialogs(page))
      .toEqual([
        { kind: "save", defaultPath: "/Users/test/notes/a.md" },
        { kind: "open", defaultPath: "/Users/test/notes" },
      ]);
  });

  test("an untitled window keeps the system default", async ({ page, loadApp }) => {
    await loadApp();
    await page.locator(".live-preview-editor .cm-content").click();

    await page.keyboard.press(`${MOD}+Shift+s`);
    await page.keyboard.press(`${MOD}+o`);

    await expect
      .poll(() => getDialogs(page))
      .toEqual([
        { kind: "save", defaultPath: undefined },
        { kind: "open", defaultPath: undefined },
      ]);
  });
});

test.describe("Cmd+Q (#138)", () => {
  async function editAndQuit(page: import("@playwright/test").Page) {
    await page.locator(".cm-line", { hasText: "Draft" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" plus an edit");
    await page.keyboard.press(`${MOD}+q`); // before auto-save's debounce
  }

  test("saves unsaved edits, then closes, when auto-save is on", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/q.md", fileContent: "Draft\n" });
    await editAndQuit(page);

    await expect.poll(() => windowClosed(page)).toBe(true);
    const writes = await getMockWrites(page);
    expect(writes.at(-1)).toEqual({ path: "/tmp/q.md", content: "Draft plus an edit\n" });
    expect(await getDialogs(page)).toEqual([]);
  });

  test("asks first when auto-save is off; Cancel keeps the window", async ({ page, loadApp }) => {
    await disableAutoSave(page);
    await loadApp({ openedFile: "/tmp/q.md", fileContent: "Draft\n", messageResponse: "Cancel" });
    await editAndQuit(page);

    await expect.poll(() => getDialogs(page)).toEqual([{ kind: "message" }]);
    expect(await windowClosed(page)).toBe(false);
    expect(await getMockWrites(page)).toEqual([]);
  });
});
