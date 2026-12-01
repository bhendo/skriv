import { test, expect } from "../fixtures";
import type { Locator } from "@playwright/test";

// CodeMirror sizes undrawn blocks from widget estimates, so tables must
// estimate close to their rendered height or the scrollbar jumps as they
// render (#104).

/** Twenty sections of tables with long inline-code cells: most of them sit
    far outside the initially rendered region. */
function tableHeavyDoc(): string {
  let doc = "# Report\n\n";
  for (let s = 1; s <= 20; s++) {
    doc += `## Section ${s}\n\nIntro ${s}.\n\n| ID | Payload | Outcome |\n| --- | --- | --- |\n`;
    for (let r = 1; r <= 6; r++) {
      const words = Array.from({ length: 10 + ((r * s * 7) % 50) }, (_, k) => `w${k}`);
      doc += `| S${s}R${r} | \`${words.join(" ")}\` | outcome ${s}.${r} |\n`;
    }
    doc += `\nClosing ${s}.\n\n`;
  }
  return doc;
}

/** scrollHeight once CodeMirror has stopped re-measuring. */
async function settledHeight(scroller: Locator): Promise<number> {
  let last = NaN;
  await expect
    .poll(async () => {
      const height = await scroller.evaluate(
        (el) => new Promise<number>((r) => requestAnimationFrame(() => r(el.scrollHeight)))
      );
      const settled = height === last;
      last = height;
      return settled;
    })
    .toBe(true);
  return last;
}

test.describe("Table height estimates", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("undrawn tables are estimated close to their rendered height", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/tables.md", fileContent: tableHeavyDoc() });
    const scroller = page.locator(".live-preview-editor .cm-scroller");
    const estimated = await settledHeight(scroller);

    // Scroll to the end so every table is drawn and measured.
    for (let i = 0; i < 100; i++) {
      const atEnd = await scroller.evaluate(
        (el) =>
          new Promise<boolean>((r) => {
            el.scrollTop += 600;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => r(el.scrollTop + el.clientHeight >= el.scrollHeight - 2))
            );
          })
      );
      if (atEnd) break;
    }
    const actual = await settledHeight(scroller);

    // One-line estimates put this document ~60% short.
    expect(Math.abs(estimated - actual) / actual).toBeLessThan(0.1);
  });
});
