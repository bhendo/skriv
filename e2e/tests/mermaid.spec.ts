import type { Locator, Page } from "@playwright/test";
import { test, expect, MOD, getOpenedUrls, type TauriMockConfig } from "../fixtures";

const MERMAID_CONTENT = `# Diagram Test

\`\`\`mermaid
graph TD
    A[Start] --> B[End]
\`\`\`
`;

const JS_CODE_BLOCK = `# Code Test

\`\`\`js
console.log("hello");
\`\`\`
`;

// Renders ~1325px wide with the flowchart spacing config — wider than the
// editor pane at the default 1280px viewport (#83).
const WIDE_MERMAID_CONTENT = `# Wide Diagram Test

\`\`\`mermaid
flowchart LR
    A[Open document] --> B{Valid path?}
    B -->|Yes| C[Render live preview]
    B -->|No| D[Show error dialog]
    C --> E[Watch file for changes]
\`\`\`
`;

const INVALID_MERMAID_CONTENT = `# Broken Diagram Test

\`\`\`mermaid
flowchart LR
    A[unterminated --> B
\`\`\`
`;

// The slowest file by far (each test loads mermaid); let its tests spread
// across workers instead of holding one worker for the whole run.
test.describe.configure({ mode: "parallel" });

/** True when `inner`'s visual bounding box sits inside `outer`'s (1px tolerance). */
async function isInside(inner: Locator, outer: Locator): Promise<boolean> {
  const innerBox = await inner.boundingBox();
  const outerBox = await outer.boundingBox();
  if (!innerBox || !outerBox) return false;
  return (
    innerBox.x >= outerBox.x - 1 &&
    innerBox.y >= outerBox.y - 1 &&
    innerBox.x + innerBox.width <= outerBox.x + outerBox.width + 1 &&
    innerBox.y + innerBox.height <= outerBox.y + outerBox.height + 1
  );
}

// The diagram libraries themselves (Vite's pre-bundled dependencies), not ui/mermaid/.
const DIAGRAM_LIBRARY = /\/\.vite\/deps\/(mermaid|panzoom)\b/;

test.describe("Mermaid loading (#118, #143)", () => {
  /** Load `fileContent`; the returned set fills with the diagram libraries it requests. */
  async function libraryRequests(
    page: Page,
    loadApp: (config: TauriMockConfig) => Promise<void>,
    fileContent: string
  ) {
    const requested = new Set<string>();
    page.on("request", (r) => {
      const library = DIAGRAM_LIBRARY.exec(r.url())?.[1];
      if (library) requested.add(library);
    });
    await loadApp({ openedFile: "/tmp/test.md", fileContent });
    return requested;
  }

  test("a document without diagrams never loads mermaid or panzoom", async ({ page, loadApp }) => {
    const requested = await libraryRequests(page, loadApp, JS_CODE_BLOCK);
    await expect(page.locator(".cm-content")).toContainText("console.log");
    expect([...requested]).toEqual([]);
  });

  // Proves the check above would see the loads if they happened.
  test("a document with a diagram loads mermaid and panzoom", async ({ page, loadApp }) => {
    const requested = await libraryRequests(page, loadApp, MERMAID_CONTENT);
    await expect(page.locator(".cm-mermaid-block svg")).toBeVisible({ timeout: 10_000 });
    expect([...requested].sort()).toEqual(["mermaid", "panzoom"]);
  });

  test("diagrams re-render when the system theme changes", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/test.md", fileContent: MERMAID_CONTENT });
    const node = page.locator(".cm-mermaid-block svg .node rect").first();
    const fill = () => node.evaluate((el) => getComputedStyle(el).fill);
    await expect(node).toBeVisible({ timeout: 10_000 });
    const light = await fill();

    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(fill).not.toBe(light);
  });
});

test.describe("Mermaid diagram rendering", () => {
  test("renders mermaid block as SVG", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block).toBeVisible({ timeout: 10_000 });
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });
  });

  test("mermaid SVG contains diagram nodes", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const svgWrapper = page.locator(".cm-mermaid-block .mermaid-svg-wrapper");
    await expect(svgWrapper.locator("svg")).toBeVisible({ timeout: 10_000 });

    await expect(svgWrapper).toContainText("Start");
    await expect(svgWrapper).toContainText("End");
  });

  test("non-mermaid code blocks render as plain fences", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: JS_CODE_BLOCK,
    });

    await expect(page.locator(".cm-mermaid-block")).toHaveCount(0);
    await expect(page.locator(".live-preview-editor .cm-content")).toContainText(
      'console.log("hello")'
    );
  });

  test("clicking the diagram reveals the fence source", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });

    await block.locator(".mermaid-svg-container").click();

    // The widget unfolds to the raw fence for editing
    await expect(page.locator(".cm-mermaid-block")).toHaveCount(0);
    await expect(page.locator(".live-preview-editor .cm-content")).toContainText("graph TD");
  });
});

const LINKED_MERMAID_CONTENT = `# Linked Diagram

\`\`\`mermaid
graph TD
    A[Docs] --> B[End]
    click A href "https://docs.test/"
\`\`\`
`;

// Mermaid renders \`click X href\` nodes as SVG anchors; following one would
// replace the app, unsaved edits included (#129).
test.describe("Mermaid diagram links", () => {
  test.beforeEach(async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/test.md", fileContent: LINKED_MERMAID_CONTENT });
    await expect(page.locator(".cm-mermaid-block svg")).toBeVisible({ timeout: 10_000 });
  });

  test("a plain click on a linked node edits the diagram without navigating", async ({ page }) => {
    const url = page.url();
    await page.locator(".cm-mermaid-block svg a", { hasText: "Docs" }).click();

    await expect(page.locator(".cm-mermaid-block")).toHaveCount(0);
    await expect(page.locator(".live-preview-editor .cm-content")).toContainText("click A href");
    expect(page.url()).toBe(url);
    expect(await getOpenedUrls(page)).toEqual([]);
  });

  test("Mod-click on a linked node opens it and keeps the diagram", async ({ page }) => {
    const url = page.url();
    await page.locator(".cm-mermaid-block svg a", { hasText: "Docs" }).click({ modifiers: [MOD] });

    await expect.poll(() => getOpenedUrls(page)).toEqual(["https://docs.test/"]);
    // panzoom reports a click 300 ms after it happens (doubleTapSpeedInMS);
    // outlast that before checking the diagram didn't switch to editing.
    await page.waitForTimeout(350);
    await expect(page.locator(".cm-mermaid-block svg")).toBeVisible();
    expect(page.url()).toBe(url);
  });

  test("links in the expanded overlay open only on Mod-click", async ({ page }) => {
    const url = page.url();
    const block = page.locator(".cm-mermaid-block");
    await block.locator(".mermaid-svg-container").hover();
    await block.locator(".mermaid-inline-toolbar button[aria-label='Expand diagram']").click();
    const link = page.locator(".mermaid-overlay svg a", { hasText: "Docs" });
    await expect(link).toBeVisible({ timeout: 5_000 });

    await link.click();
    await link.click({ modifiers: [MOD] });

    await expect.poll(() => getOpenedUrls(page)).toEqual(["https://docs.test/"]);
    await expect(page.locator(".mermaid-overlay")).toBeVisible();
    expect(page.url()).toBe(url);
  });
});

test.describe("Mermaid expand overlay", () => {
  test("inline toolbar appears on hover", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });

    const toolbar = block.locator(".mermaid-inline-toolbar");
    await expect(toolbar).toBeAttached();
    await expect(toolbar).toHaveCSS("opacity", "0");

    await block.locator(".mermaid-svg-container").hover();
    await expect(toolbar).toHaveCSS("opacity", "1");
  });

  test("clicking expand opens overlay, Esc closes it", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });

    await block.locator(".mermaid-svg-container").hover();
    await block.locator(".mermaid-inline-toolbar button[aria-label='Expand diagram']").click();

    const overlay = page.locator(".mermaid-overlay");
    await expect(overlay).toBeVisible({ timeout: 5_000 });
    await expect(overlay.locator("svg")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(overlay).not.toBeVisible();
  });

  test("clicking backdrop closes overlay", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });

    await block.locator(".mermaid-svg-container").hover();
    await block.locator(".mermaid-inline-toolbar button[aria-label='Expand diagram']").click();
    await expect(page.locator(".mermaid-overlay")).toBeVisible({
      timeout: 5_000,
    });

    await page.locator(".mermaid-overlay-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".mermaid-overlay")).not.toBeVisible();
  });

  test("close button in toolbar closes overlay", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    await expect(block.locator(".mermaid-svg-wrapper svg")).toBeVisible({
      timeout: 10_000,
    });

    await block.locator(".mermaid-svg-container").hover();
    await block.locator(".mermaid-inline-toolbar button[aria-label='Expand diagram']").click();
    await expect(page.locator(".mermaid-overlay")).toBeVisible({
      timeout: 5_000,
    });

    await page.locator('.mermaid-overlay-toolbar button[aria-label="Close"]').click();
    await expect(page.locator(".mermaid-overlay")).not.toBeVisible();
  });
});

// The inline block and the overlay share one set of fit/zoom controls (#120).
test.describe("Mermaid zoom controls", () => {
  /** The zoom panzoom has applied to `wrapper`, read after its next frame
   *  (panzoom applies a transform on the frame after the change). */
  function scaleOf(wrapper: Locator): Promise<number> {
    return wrapper.evaluate(async (el) => {
      await new Promise(requestAnimationFrame);
      return new DOMMatrix(getComputedStyle(el).transform).a;
    });
  }

  async function expectScale(wrapper: Locator, expected: number): Promise<void> {
    await expect.poll(async () => Math.abs((await scaleOf(wrapper)) - expected)).toBeLessThan(0.01);
  }

  /** Zoom in and out with `toolbar`'s buttons, then zoom past `viewport`'s
   *  edges and fit the diagram back inside it. */
  async function zoomAndFit(toolbar: Locator, wrapper: Locator, viewport: Locator) {
    const button = (name: string) => toolbar.getByRole("button", { name, exact: true });
    const svg = wrapper.locator("svg");
    const start = await scaleOf(wrapper);

    await button("Zoom in").click();
    await expectScale(wrapper, start * 1.5);
    await button("Zoom out").click();
    await expectScale(wrapper, start * 1.5 * 0.67);

    for (let i = 0; i < 3; i++) await button("Zoom in").click();
    await expect.poll(() => isInside(svg, viewport)).toBe(false);
    await button("Fit to view").click();
    await expect.poll(() => isInside(svg, viewport)).toBe(true);
  }

  test("inline block and expand overlay zoom and fit", async ({ page, loadApp }) => {
    await loadApp({ openedFile: "/tmp/test.md", fileContent: WIDE_MERMAID_CONTENT });
    const block = page.locator(".cm-mermaid-block");
    const inlineWrapper = block.locator(".mermaid-svg-wrapper");
    const container = block.locator(".mermaid-svg-container");
    await expect.poll(() => isInside(inlineWrapper.locator("svg"), container)).toBe(true);

    await container.hover();
    await zoomAndFit(block, inlineWrapper, container);
    // panzoom reports a click 300 ms late; toolbar presses never start an edit.
    await page.waitForTimeout(350);
    await expect(block).toBeVisible();

    await block.getByRole("button", { name: "Expand diagram" }).click();
    const overlay = page.getByRole("dialog", { name: "Expanded mermaid diagram" });
    const wrapper = overlay.locator(".mermaid-overlay-wrapper");
    // The overlay opens at the inline zoom.
    await expectScale(wrapper, await scaleOf(inlineWrapper));
    await zoomAndFit(overlay, wrapper, overlay.locator(".mermaid-overlay-content"));

    // The overlay's keys run the same controls.
    const fitted = await scaleOf(wrapper);
    await page.keyboard.press("=");
    await expectScale(wrapper, fitted * 1.5);
    await page.keyboard.press("0");
    await expectScale(wrapper, fitted);
  });
});

test.describe("Mermaid layout width (#83)", () => {
  test("wide flowchart scales to fit without inflating the content plane", async ({
    page,
    loadApp,
  }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: WIDE_MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    const svg = block.locator(".mermaid-svg-wrapper svg");
    const container = block.locator(".mermaid-svg-container");
    await expect(svg).toBeVisible({ timeout: 10_000 });

    // The SVG's natural width must stay out of layout flow: the content
    // plane keeps the pane width instead of overflowing horizontally.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const scroller = document.querySelector(".cm-scroller")!;
          return scroller.scrollWidth - scroller.clientWidth;
        })
      )
      .toBeLessThanOrEqual(1);

    // Fit-to-width: the transformed SVG sits inside the container
    // (bounding boxes account for the pan/zoom CSS transform). Poll
    // because panzoom attaches a frame after the render resolves.
    await expect.poll(() => isInside(svg, container)).toBe(true);

    // Round-trip: cursor into the fence and back out re-creates the
    // widget from the SVG cache; it must still fit.
    await container.click();
    await expect(page.locator(".cm-mermaid-block")).toHaveCount(0);
    await page.locator(".cm-line").first().click();
    await expect(svg).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => isInside(svg, container)).toBe(true);
  });

  test("invalid source shows the error state fully visible", async ({ page, loadApp }) => {
    await loadApp({
      openedFile: "/tmp/test.md",
      fileContent: INVALID_MERMAID_CONTENT,
    });

    const block = page.locator(".cm-mermaid-block");
    const error = block.locator(".mermaid-error");
    const container = block.locator(".mermaid-svg-container");
    await expect(error).toBeVisible({ timeout: 10_000 });

    // The error stays in flow so it grows the container past its 60px
    // min-height instead of being clipped by overflow: hidden.
    const containerBox = await container.boundingBox();
    expect(containerBox).not.toBeNull();
    expect(containerBox!.height).toBeGreaterThan(60);
    expect(await isInside(error, container)).toBe(true);
  });
});
