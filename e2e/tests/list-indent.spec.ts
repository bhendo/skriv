import type { Page } from "@playwright/test";
import { test, expect, MOD, getMockWrites, waitForWrite } from "../fixtures";

// The document is the markdown source, so the assertions go through the save
// mock: Cmd+S writes the exact buffer, indentation and markers included.
async function saveAndReadDoc(page: Page) {
  const before = (await getMockWrites(page)).length;
  await page.keyboard.press(`${MOD}+s`);
  const writes = await waitForWrite(page, { count: before + 1 });
  return writes.at(-1)!.content;
}

test.describe("List-aware Tab/Shift-Tab (#85)", () => {
  test("Tab nests and renumbers an ordered item; Shift-Tab restores it", async ({
    page,
    loadApp,
  }) => {
    const source = "1. one\n2. two\n3. three\n4. four\n";
    await loadApp({ openedFile: "/tmp/test.md", fileContent: source });
    const editor = page.locator(".live-preview-editor .cm-content");
    await editor.getByText("three").click();

    await page.keyboard.press("Tab");
    expect(await saveAndReadDoc(page)).toBe("1. one\n2. two\n   1. three\n3. four\n");

    await page.keyboard.press("Shift+Tab");
    expect(await saveAndReadDoc(page)).toBe(source);
  });
});
