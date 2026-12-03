import { test as base, expect, type Page } from "@playwright/test";
import {
  injectTauriMock,
  type MockDialog,
  type MockWrite,
  type TauriMockConfig,
} from "./tauri-mock";

export { expect };
export type { TauriMockConfig };

export const MOD = process.platform === "darwin" ? "Meta" : "Control";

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

/** Poll until at least one mocked write lands, then return all of them. */
export async function waitForWrite(page: Page, timeout = 10_000): Promise<MockWrite[]> {
  await expect
    .poll(() => getMockWrites(page).then((w) => w.length), { timeout })
    .toBeGreaterThan(0);
  return getMockWrites(page);
}

export const test = base.extend<{
  loadApp: (config?: TauriMockConfig) => Promise<void>;
}>({
  loadApp: async ({ page }, use) => {
    // The mock answers an unhandled command with null, which can pass for a
    // real answer (a dialog dismissed, no file open); fail the test instead
    // so the mock tracks what the app calls.
    const unhandled: string[] = [];
    page.on("console", (msg) => {
      if (msg.text().startsWith("[tauri-mock] unhandled command")) unhandled.push(msg.text());
    });
    const loadApp = async (config: TauriMockConfig = {}) => {
      await injectTauriMock(page, config);
      await page.goto("/");
      await page.waitForSelector(".live-preview-editor .cm-content", { timeout: 10_000 });
    };
    await use(loadApp);
    expect(unhandled).toEqual([]);
  },
});
