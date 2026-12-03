import { describe, it, expect, beforeAll } from "vitest";
import { openOverlay } from "../../mermaid/overlay";
import { loadPanZoom, type Dimensions, type Transform } from "../../mermaid/panzoom";

// The surface loads panzoom before any diagram can be expanded.
beforeAll(() => loadPanZoom());

describe("openOverlay", () => {
  it("appends overlay backdrop to document.body", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const backdrop = document.querySelector(".mermaid-overlay-backdrop");
    expect(backdrop).not.toBeNull();
    expect(document.body.contains(backdrop)).toBe(true);
    handle.close();
  });

  it("removes overlay from DOM on close", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    handle.close();
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
  });

  it("clones SVG into overlay content", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const content = document.querySelector(".mermaid-overlay-content");
    expect(content?.innerHTML).toContain("<svg");
    handle.close();
  });

  it("sets aria attributes for accessibility", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const overlay = document.querySelector(".mermaid-overlay");
    expect(overlay?.getAttribute("role")).toBe("dialog");
    expect(overlay?.getAttribute("aria-modal")).toBe("true");
    handle.close();
  });

  it("sets overflow hidden on body while open", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    expect(document.body.style.overflow).toBe("hidden");
    handle.close();
    expect(document.body.style.overflow).toBe("");
  });

  it("enforces singleton — opening a second closes the first", () => {
    openOverlay({
      svgHtml: '<svg id="first"><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const handle2 = openOverlay({
      svgHtml: '<svg id="second"><rect width="200" height="200"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const backdrops = document.querySelectorAll(".mermaid-overlay-backdrop");
    expect(backdrops.length).toBe(1);
    const content = document.querySelector(".mermaid-overlay-content");
    expect(content?.innerHTML).toContain("second");
    handle2.close();
  });

  it("calls onClose callback with transform and overlay dimensions", () => {
    let closedWith: { transform: Transform; dims: Dimensions } | null = null;
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 10, y: 20, scale: 0.5 },
      inlineContainerDimensions: { width: 800, height: 400 },
      onClose: (finalTransform, overlayDimensions) => {
        closedWith = { transform: finalTransform, dims: overlayDimensions };
      },
    });
    handle.close();
    expect(closedWith).not.toBeNull();
    expect(closedWith!.transform).toHaveProperty("scale");
    expect(closedWith!.dims).toHaveProperty("width");
  });
});

describe("overlay toolbar", () => {
  it("renders close, fit, zoom-in, zoom-out buttons with aria-labels", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const toolbar = document.querySelector(".mermaid-overlay-toolbar");
    const buttons = toolbar?.querySelectorAll("button");
    expect(buttons?.length).toBe(4);
    const labels = Array.from(buttons!).map((b) => b.getAttribute("aria-label"));
    expect(labels).toContain("Fit to view");
    expect(labels).toContain("Zoom in");
    expect(labels).toContain("Zoom out");
    expect(labels).toContain("Close");
    handle.close();
  });

  it("close button removes overlay", () => {
    openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const closeBtn = document.querySelector(
      '.mermaid-overlay-toolbar button[aria-label="Close"]'
    ) as HTMLButtonElement;
    closeBtn.click();
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
  });
});

describe("overlay keyboard shortcuts", () => {
  it("Esc closes overlay", () => {
    openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
  });

  it("keyboard listener is removed after close", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    handle.close();
    const handle2 = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
    handle2.close();
  });

  it("Esc works even when target is an input element", () => {
    openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
    input.remove();
  });

  it("zoom keys skip when target is an input element", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    expect(document.querySelector(".mermaid-overlay-backdrop")).not.toBeNull();
    input.remove();
    handle.close();
  });
});

describe("overlay focus management", () => {
  it("focuses the overlay on open", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const overlay = document.querySelector(".mermaid-overlay");
    expect(document.activeElement).toBe(overlay);
    handle.close();
  });
});

describe("overlay backdrop click", () => {
  it("clicking backdrop closes overlay", () => {
    openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const backdrop = document.querySelector(".mermaid-overlay-backdrop") as HTMLElement;
    backdrop.click();
    expect(document.querySelector(".mermaid-overlay-backdrop")).toBeNull();
  });

  it("clicking overlay content does NOT close", () => {
    const handle = openOverlay({
      svgHtml: '<svg><rect width="100" height="100"/></svg>',
      initialTransform: { x: 0, y: 0, scale: 1 },
      inlineContainerDimensions: { width: 800, height: 400 },
    });
    const overlay = document.querySelector(".mermaid-overlay") as HTMLElement;
    overlay.click();
    expect(document.querySelector(".mermaid-overlay-backdrop")).not.toBeNull();
    handle.close();
  });
});
