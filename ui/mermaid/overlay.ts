import type { PanZoom } from "panzoom";
import { guardDiagramLinks } from "./links";
import {
  computeDiagramCenter,
  computeTransformForContainer,
  createPanZoomWithTransform,
  panZoomControls,
  toolbarButton,
  type Dimensions,
  type Transform,
} from "./panzoom";

export interface OverlayOptions {
  svgHtml: string;
  initialTransform: Transform;
  inlineContainerDimensions: Dimensions;
  /** Called when the overlay is closed by user interaction (Esc, close button,
   *  backdrop click). NOT called when closed programmatically due to content
   *  change — use closeWithoutCallback() for that case. */
  onClose?: (finalTransform: Transform, overlayDimensions: Dimensions) => void;
}

export interface OverlayHandle {
  /** Close overlay AND fire onClose callback (user-initiated close). */
  close: () => void;
  /** Close overlay WITHOUT firing onClose (content-change close). */
  closeWithoutCallback: () => void;
}

let activeOverlay: OverlayHandle | null = null;

export function openOverlay(options: OverlayOptions): OverlayHandle {
  if (activeOverlay) {
    activeOverlay.closeWithoutCallback();
  }

  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";

  const backdrop = document.createElement("div");
  backdrop.className = "mermaid-overlay-backdrop";

  const overlay = document.createElement("div");
  overlay.className = "mermaid-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Expanded mermaid diagram");
  backdrop.appendChild(overlay);

  const toolbar = document.createElement("div");
  toolbar.className = "mermaid-overlay-toolbar";
  overlay.appendChild(toolbar);

  const content = document.createElement("div");
  content.className = "mermaid-overlay-content";
  overlay.appendChild(content);
  guardDiagramLinks(content);

  const wrapper = document.createElement("div");
  wrapper.className = "mermaid-overlay-wrapper";
  wrapper.innerHTML = options.svgHtml;
  content.appendChild(wrapper);

  document.body.appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add("visible"));

  // Compute synced transform and initialize panzoom
  const diagramCenter = computeDiagramCenter(
    options.initialTransform,
    options.inlineContainerDimensions
  );
  const overlayTransform = computeTransformForContainer(
    diagramCenter,
    { width: content.clientWidth, height: content.clientHeight },
    options.initialTransform.scale
  );

  let pzInstance: PanZoom | null = createPanZoomWithTransform(wrapper, overlayTransform);

  const controls = panZoomControls(() => pzInstance, content);

  function teardown(): void {
    if (pzInstance) {
      pzInstance.dispose();
      pzInstance = null;
    }
    document.removeEventListener("keydown", onKeyDown);
    document.body.style.overflow = previousOverflow;
    backdrop.remove();
    activeOverlay = null;
  }

  function close(): void {
    const finalTransform = pzInstance?.getTransform() ?? options.initialTransform;
    const currentDims = { width: content.clientWidth, height: content.clientHeight };
    options.onClose?.(finalTransform, currentDims);
    teardown();
  }

  toolbar.append(...controls.buttons, toolbarButton("✕", "Close", close));

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      close();
      return;
    }
    if (isEditableTarget(e.target)) return;
    if (e.key === "0") {
      controls.fitToView();
    } else if (e.key === "+" || e.key === "=") {
      controls.zoomIn();
    } else if (e.key === "-") {
      controls.zoomOut();
    }
  }

  document.addEventListener("keydown", onKeyDown);

  overlay.setAttribute("tabindex", "-1");
  overlay.focus();

  const handle: OverlayHandle = { close, closeWithoutCallback: teardown };
  activeOverlay = handle;
  return handle;
}
