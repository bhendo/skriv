import { describe, it, expect, vi, afterEach } from "vitest";
import type { PanZoom } from "panzoom";
import {
  computeDiagramCenter,
  computeTransformForContainer,
  computeFitToView,
  panZoomControls,
} from "../../mermaid/panzoom";

describe("computeDiagramCenter", () => {
  it("computes center point of visible area in diagram coordinates", () => {
    const center = computeDiagramCenter({ x: 100, y: 50, scale: 0.5 }, { width: 800, height: 400 });
    expect(center).toEqual({ x: 600, y: 300 });
  });

  it("handles scale of 1 (no zoom)", () => {
    const center = computeDiagramCenter({ x: 0, y: 0, scale: 1 }, { width: 800, height: 400 });
    expect(center).toEqual({ x: 400, y: 200 });
  });
});

describe("computeTransformForContainer", () => {
  it("computes panzoom transform to center a diagram point in a container", () => {
    const transform = computeTransformForContainer(
      { x: 600, y: 300 },
      { width: 1600, height: 900 },
      0.5
    );
    expect(transform).toEqual({ x: 500, y: 300, scale: 0.5 });
  });
});

describe("round-trip transform sync", () => {
  it("inline→overlay→inline preserves diagram center", () => {
    const inlineTransform = { x: 100, y: 50, scale: 0.5 };
    const inlineDims = { width: 800, height: 400 };
    const overlayDims = { width: 1600, height: 900 };

    const center = computeDiagramCenter(inlineTransform, inlineDims);
    const overlayTransform = computeTransformForContainer(
      center,
      overlayDims,
      inlineTransform.scale
    );
    const centerBack = computeDiagramCenter(overlayTransform, overlayDims);
    const inlineBack = computeTransformForContainer(centerBack, inlineDims, inlineTransform.scale);

    expect(inlineBack.x).toBeCloseTo(inlineTransform.x, 10);
    expect(inlineBack.y).toBeCloseTo(inlineTransform.y, 10);
    expect(inlineBack.scale).toBeCloseTo(inlineTransform.scale, 10);
  });
});

describe("computeFitToView", () => {
  it("fits diagram to overlay using both dimensions without upscaling", () => {
    const result = computeFitToView({ width: 3200, height: 1000 }, { width: 1600, height: 900 });
    expect(result.scale).toBeCloseTo(0.5);
    expect(result.x).toBeCloseTo(0);
  });

  it("fits diagram to overlay height when taller than wide", () => {
    const result = computeFitToView({ width: 800, height: 1800 }, { width: 1600, height: 900 });
    expect(result.scale).toBeCloseTo(0.5);
  });

  it("does not upscale small diagrams", () => {
    const result = computeFitToView({ width: 400, height: 200 }, { width: 1600, height: 900 });
    expect(result.scale).toBe(1);
  });
});

describe("panZoomControls", () => {
  function fakePanZoom(scale = 1) {
    const pz = { zoomTo: vi.fn(), zoomAbs: vi.fn(), moveTo: vi.fn(), getTransform: vi.fn() };
    pz.getTransform.mockReturnValue({ x: 0, y: 0, scale });
    return pz;
  }
  const asPanZoom = (pz: ReturnType<typeof fakePanZoom>) => pz as unknown as PanZoom;

  /** A `width`×`height` viewport holding an SVG that renders `svgBox` big. */
  function viewport(width: number, height: number, svgBox = { width: 0, height: 0 }) {
    const el = document.createElement("div");
    Object.defineProperty(el, "clientWidth", { value: width });
    Object.defineProperty(el, "clientHeight", { value: height });
    el.innerHTML = "<div><svg></svg></div>";
    el.querySelector("svg")!.getBoundingClientRect = () => ({ ...svgBox }) as DOMRect;
    return el;
  }

  it("zooms whichever instance is current around the viewport center", () => {
    const first = fakePanZoom();
    const second = fakePanZoom();
    let current = first;
    const controls = panZoomControls(() => asPanZoom(current), viewport(400, 200));

    controls.zoomIn();
    current = second; // the inline block re-rendered
    controls.zoomOut();

    expect(first.zoomTo).toHaveBeenCalledExactlyOnceWith(200, 100, 1.5);
    expect(second.zoomTo).toHaveBeenCalledExactlyOnceWith(200, 100, 0.67);
  });

  it("fits the diagram's unzoomed size into the viewport", () => {
    const pz = fakePanZoom(2);
    // Rendered 800×400 at 2× zoom: 400×200 unzoomed, half the viewport's width.
    const controls = panZoomControls(
      () => asPanZoom(pz),
      viewport(200, 200, { width: 800, height: 400 })
    );

    controls.fitToView();

    expect(pz.zoomAbs).toHaveBeenCalledWith(0, 0, 0.5);
    expect(pz.moveTo).toHaveBeenCalledWith(0, 50);
  });

  it("does nothing before a diagram is attached", () => {
    const controls = panZoomControls(() => null, viewport(200, 200));
    expect(() => [controls.fitToView(), controls.zoomIn(), controls.zoomOut()]).not.toThrow();
  });

  it("keeps button presses from reaching the diagram", () => {
    const pz = fakePanZoom();
    const view = viewport(200, 200);
    const onDiagramEvent = vi.fn();
    for (const type of ["mousedown", "dblclick", "click"]) {
      view.addEventListener(type, onDiagramEvent);
    }
    view.append(...panZoomControls(() => asPanZoom(pz), view).buttons);
    const zoomIn = view.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!;

    // panzoom on the diagram listens for presses and double clicks.
    for (const type of ["mousedown", "dblclick", "click"]) {
      zoomIn.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }

    expect(pz.zoomTo).toHaveBeenCalledOnce();
    expect(onDiagramEvent).not.toHaveBeenCalled();
  });
});

describe("loadPanZoom (#143)", () => {
  const target = { x: 10, y: 20, scale: 0.5 };

  /** An element panzoom can attach to: it pans an element inside a parent. */
  function diagram() {
    const el = document.createElement("div");
    document.createElement("div").appendChild(el);
    return el;
  }

  /** A fresh panzoom module, so each test starts with panzoom unloaded. */
  async function freshPanZoom() {
    vi.resetModules();
    return import("../../mermaid/panzoom");
  }

  afterEach(() => vi.doUnmock("panzoom"));

  it("must resolve before a diagram gets pan/zoom", async () => {
    const { createPanZoomWithTransform, loadPanZoom } = await freshPanZoom();
    const el = diagram();
    expect(() => createPanZoomWithTransform(el, target)).toThrow(/before loadPanZoom/);

    await Promise.all([loadPanZoom(), loadPanZoom()]);
    const pz = createPanZoomWithTransform(el, target);
    expect(pz.getTransform()).toEqual(target);
    pz.dispose();
  });

  it("retries after a failed load instead of caching the failure", async () => {
    let failNext = true;
    vi.doMock("panzoom", async (importOriginal) => {
      if (failNext) {
        failNext = false;
        throw new Error("load failed");
      }
      return importOriginal();
    });
    const { createPanZoomWithTransform, loadPanZoom } = await freshPanZoom();
    // Vitest wraps a mock factory's error in its own message.
    await expect(loadPanZoom()).rejects.toThrow();

    await loadPanZoom();
    createPanZoomWithTransform(diagram(), target).dispose();
  });
});
