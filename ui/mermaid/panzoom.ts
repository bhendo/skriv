/** Pan/zoom for mermaid diagrams, shared by the inline block and the expand overlay. */
import type { PanZoom } from "panzoom";

let createPanZoom: typeof import("panzoom").default | null = null;
let panZoomReady: Promise<void> | null = null;

/**
 * panzoom, loaded with mermaid on the first diagram render (#143): it serves
 * nothing else, so a document without diagrams never loads it. The surface
 * awaits this before it shows any SVG, so everything below that runs on a
 * shown diagram can create instances synchronously.
 */
export function loadPanZoom(): Promise<void> {
  panZoomReady ??= import("panzoom")
    .then(({ default: create }) => {
      createPanZoom = create;
    })
    .catch((err: unknown) => {
      panZoomReady = null; // let the next diagram retry
      throw err;
    });
  return panZoomReady;
}

// Intentionally defines its own Transform/Dimensions interfaces rather than
// importing panzoom's Transform — keeps the transform math decoupled from panzoom
// for testability. Structurally compatible via TypeScript's structural typing.
export interface Transform {
  x: number;
  y: number;
  scale: number;
}

export interface Dimensions {
  width: number;
  height: number;
}

export function computeDiagramCenter(
  transform: Transform,
  container: Dimensions
): { x: number; y: number } {
  return {
    x: (container.width / 2 - transform.x) / transform.scale,
    y: (container.height / 2 - transform.y) / transform.scale,
  };
}

export function computeTransformForContainer(
  diagramCenter: { x: number; y: number },
  container: Dimensions,
  scale: number
): Transform {
  return {
    x: container.width / 2 - diagramCenter.x * scale,
    y: container.height / 2 - diagramCenter.y * scale,
    scale,
  };
}

export function computeFitToView(
  svgDimensions: Dimensions,
  containerDimensions: Dimensions
): Transform {
  const scale = Math.min(
    containerDimensions.width / svgDimensions.width,
    containerDimensions.height / svgDimensions.height,
    1
  );
  return {
    x: (containerDimensions.width - svgDimensions.width * scale) / 2,
    y: (containerDimensions.height - svgDimensions.height * scale) / 2,
    scale,
  };
}

const PANZOOM_OPTS = { maxZoom: 5, minZoom: 0.2, smoothScroll: false };

/** Create panzoom and set exact transform. Constructor options can't be used
 *  for this — they internally call zoomAbs which produces wrong x/y values
 *  for non-zero offsets on DOM elements. */
export function createPanZoomWithTransform(
  element: HTMLElement,
  target: Transform,
  extraOpts?: Record<string, unknown>
): PanZoom {
  if (!createPanZoom) throw new Error("createPanZoomWithTransform called before loadPanZoom()");
  const pz = createPanZoom(element, { ...PANZOOM_OPTS, ...extraOpts });
  pz.zoomAbs(0, 0, target.scale);
  pz.moveTo(target.x, target.y);
  return pz;
}

/** A diagram toolbar button. Its presses stay on the button: panzoom on the
 *  diagram behind it would start a pan, report a click (which starts editing
 *  the inline block), or zoom on a double click. */
export function toolbarButton(text: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.textContent = text;
  btn.setAttribute("aria-label", label);
  for (const type of ["mousedown", "dblclick", "click"]) {
    btn.addEventListener(type, (e) => e.stopPropagation());
  }
  btn.addEventListener("click", onClick);
  return btn;
}

export interface PanZoomControls {
  fitToView(): void;
  zoomIn(): void;
  zoomOut(): void;
  /** Fit, zoom in, and zoom out buttons wired to the actions above. */
  buttons: HTMLButtonElement[];
}

/**
 * Fit and zoom for a diagram panning inside `viewport`, shared by the inline
 * block and the expand overlay. `getPanZoom` is read on every action because
 * the inline block replaces its instance on each render.
 */
export function panZoomControls(
  getPanZoom: () => PanZoom | null,
  viewport: HTMLElement
): PanZoomControls {
  const zoomBy = (factor: number) =>
    getPanZoom()?.zoomTo(viewport.clientWidth / 2, viewport.clientHeight / 2, factor);
  const zoomIn = () => zoomBy(1.5);
  const zoomOut = () => zoomBy(0.67);

  const fitToView = () => {
    const pz = getPanZoom();
    const svg = viewport.querySelector("svg");
    if (!pz || !svg) return;
    // The rendered box divided by the current zoom is the natural size.
    const { width, height } = svg.getBoundingClientRect();
    const { scale } = pz.getTransform();
    const fit = computeFitToView(
      { width: width / scale, height: height / scale },
      { width: viewport.clientWidth, height: viewport.clientHeight }
    );
    pz.zoomAbs(0, 0, fit.scale);
    pz.moveTo(fit.x, fit.y);
  };

  return {
    fitToView,
    zoomIn,
    zoomOut,
    buttons: [
      toolbarButton("⊞", "Fit to view", fitToView),
      toolbarButton("+", "Zoom in", zoomIn),
      toolbarButton("−", "Zoom out", zoomOut),
    ],
  };
}
