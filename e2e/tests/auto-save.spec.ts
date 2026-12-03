import type { Page } from "@playwright/test";
import { test, expect, MOD, disableAutoSave, waitForWrite } from "../fixtures";

// Auto-save debounce is 1s (AUTO_SAVE_DEBOUNCE_MS); only the first test waits
// it out. A window blur saves at once through the same checks, so the other
// tests use that.

/** Tell the app its window lost focus, as the native window would. */
async function blurWindow(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
}

test.describe("Auto-save", () => {
  test("saves after typing stops, without Cmd+S", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: "Hello world\n",
    });

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" auto saved");
    await expect(editor).toContainText("auto saved");

    const writes = await waitForWrite(page);
    const lastWrite = writes.at(-1)!;
    expect(lastWrite.path).toBe("/tmp/test.md");
    expect(lastWrite.content).toContain("auto saved");
  });

  test("does not save when the preference is off", async ({ page, loadApp }) => {
    await disableAutoSave(page);
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: "Hello world\n",
    });

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" not auto saved");
    await expect(editor).toContainText("not auto saved");

    // With the preference on, a blur saves at once; the debounced save goes
    // through the same check (useAutoSave's fire). More typing keeps the
    // document dirty, so a wrongful save here would be a second write.
    await blurWindow(page);
    await page.keyboard.type(" still");
    await expect(editor).toContainText("not auto saved still");

    // Manual save still works with the preference off, and is the only write.
    await page.keyboard.press(`${MOD}+s`);
    const writes = await waitForWrite(page);
    expect(writes).toHaveLength(1);
    expect(writes[0].content).toContain("not auto saved still");
  });

  test("source mode survives an auto-save", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: "# Title\n\nBody\n",
    });

    const livePreview = page.locator(".live-preview-editor .cm-content");
    await livePreview.click();
    await page.keyboard.press(`${MOD}+m`);

    const sourceEditor = page.locator(".source-editor .cm-content");
    await expect(sourceEditor).toBeVisible();

    await sourceEditor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited in source");
    await blurWindow(page);

    const writes = await waitForWrite(page);
    expect(writes.at(-1)!.content).toContain("edited in source");

    // The regression this guards: the save echo used to reset sourceMode,
    // remounting live preview and dropping the cursor mid-typing.
    await expect(sourceEditor).toBeVisible();
    await expect(page.locator(".live-preview-editor")).toHaveCount(0);

    // The buffer is still live for further edits.
    await page.keyboard.type(" and still typing");
    await expect(sourceEditor).toContainText("and still typing");
  });

  test("saves immediately on window blur", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: "Hello world\n",
    });

    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" blurred");
    await expect(editor).toContainText("blurred");

    // The write must land well before the 1s debounce would have fired.
    await blurWindow(page);

    const writes = await waitForWrite(page, { timeout: 500 });
    expect(writes.at(-1)!.content).toContain("blurred");
  });
});
