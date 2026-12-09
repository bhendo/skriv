import { test as base, expect, type Locator, type Page } from "@playwright/test";
import {
  injectTauriMock,
  type MockDialog,
  type MockWrite,
  type TauriMockConfig,
} from "./tauri-mock";

export { expect };
export type { TauriMockConfig };

export const MOD = process.platform === "darwin" ? "Meta" : "Control";

/**
 * Toggle Files (#156): macOS's Show Sidebar key there, VS Code's Explorer key
 * elsewhere. The uppercase E matters: "Shift+e" sends key "e" with Shift
 * held, which no keyboard does, and CodeMirror matches a character key
 * without its Shift, so the editor ran Ctrl-e (inline code) on Linux.
 */
export const FILES_KEY = process.platform === "darwin" ? "Control+Meta+s" : "Control+Shift+E";

/** Markdown doc of `sections` numbered sections, each tall enough to scroll. */
export function longDoc(sections: number): string {
  let doc = "";
  for (let i = 1; i <= sections; i++) {
    doc += `# Section ${i}\n\n`;
    for (let p = 1; p <= 25; p++) {
      doc += `Paragraph ${p} of section ${i}, long enough to make each section scroll.\n\n`;
    }
  }
  return doc;
}

// Anchored: hasText strings match case-insensitive substrings, which would
// also hit "…of section N…" paragraph lines. The optional "# " covers raw
// source-mode lines and the syntax marks live preview keeps in the DOM.
export function headingLine(n: number): RegExp {
  return new RegExp(`^(# )?Section ${n}$`);
}

/** An element's laid-out box; throws if it has none. */
export async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error("element not laid out");
  return b;
}

/** The live-preview text column: a line spans the content box less its side padding. */
export function textBox(page: Page) {
  return box(page.locator(".live-preview-editor .cm-line").first());
}

/** Open Files, closed in a first window, with its top-left button (#156). */
export async function openFiles(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Toggle Files" }).click();
  await expect(page.locator(".sidebar")).toBeVisible();
}

/**
 * Close the outline, open in a first window, with its top-right button
 * (#156): the list in the margin, or the ticks that stand in for it (#164).
 */
export async function closeOutline(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Toggle Outline" }).click();
  await expect(page.locator(".outline, .outline-ticks")).toHaveCount(0);
}

/** Wait for the app to show its editor, after a load or reload. */
async function waitForEditor(page: Page): Promise<void> {
  await page.waitForSelector(".live-preview-editor .cm-content", { timeout: 10_000 });
}

/**
 * Reload the page: the app starts over, as in a new window, with the same
 * storage and mock config.
 */
export async function reloadApp(page: Page): Promise<void> {
  await page.reload();
  await waitForEditor(page);
}

export async function getMockWrites(page: Page): Promise<MockWrite[]> {
  return page.evaluate(() => window.__TAURI_MOCK_WRITES__ ?? []);
}

/** Whether the app asked to close this window (close_window). */
export async function windowClosed(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__TAURI_MOCK_CLOSED__ ?? false);
}

/** Dialogs the app showed, in order. */
export async function getDialogs(page: Page): Promise<MockDialog[]> {
  return page.evaluate(() => window.__TAURI_MOCK_DIALOGS__ ?? []);
}

/** Rewrite a file on the mock disk, as another app would, and tell the window. */
export async function changeFileOnDisk(page: Page, path: string, content: string): Promise<void> {
  await page.evaluate(
    ([p, c]) => {
      window.__TAURI_MOCK_FILES__![p] = c;
    },
    [path, content]
  );
  await emitEvent(page, "file-changed");
}

/** Turn auto-save off for the next page load (call before loadApp). */
export async function disableAutoSave(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("skriv:auto-save", "0"));
}

/** Deliver a backend event (e.g. "file-changed") to the page's listeners. */
export async function emitEvent(page: Page, event: string, payload?: unknown): Promise<void> {
  await page.evaluate(([e, p]) => window.__TAURI_MOCK_EMIT__?.(e as string, p), [event, payload]);
}

/** URLs the app handed to the opener plugin, in order. */
export async function getOpenedUrls(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__TAURI_MOCK_OPENED_URLS__ ?? []);
}

/**
 * Poll until at least `count` mocked writes have landed, then return all of
 * them. Polls every 100 ms rather than expect.poll's backoff (100, 250, 500,
 * 1000 ms), which would see a write at ~1 s only at ~1.85 s.
 */
export async function waitForWrite(
  page: Page,
  { count = 1, timeout = 10_000 }: { count?: number; timeout?: number } = {}
): Promise<MockWrite[]> {
  await expect
    .poll(() => getMockWrites(page).then((w) => w.length), { timeout, intervals: [100] })
    .toBeGreaterThanOrEqual(count);
  return getMockWrites(page);
}

export const test = base.extend<{
  loadApp: (config?: TauriMockConfig) => Promise<void>;
}>({
  loadApp: async ({ page }, use) => {
    // The mock answers an unhandled command with null, which can pass for a
    // real answer (a dialog dismissed, no file open), and rejects a plugin
    // command the capability doesn't grant, which the app may swallow. Fail
    // the test on either, so the mock tracks what the app calls and a call
    // the packaged app would refuse fails here. (Commands only: the mock
    // doesn't model permission scopes, such as the opener's URL schemes.)
    const mockWarnings: string[] = [];
    page.on("console", (msg) => {
      if (msg.text().startsWith("[tauri-mock] ")) mockWarnings.push(msg.text());
    });
    const loadApp = async (config: TauriMockConfig = {}) => {
      await injectTauriMock(page, config);
      await page.goto("/");
      await waitForEditor(page);
    };
    await use(loadApp);
    expect(mockWarnings).toEqual([]);
  },
});
