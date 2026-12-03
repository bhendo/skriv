import {
  loadMermaid,
  fixViewBox,
  nextDiagramId,
  registerThemeRerender,
  unregisterThemeRerender,
  getCachedSvg,
  cacheSvg,
} from "./renderer";
import { openOverlay, type OverlayHandle } from "./overlay";
import {
  computeDiagramCenter,
  computeTransformForContainer,
  createPanZoomWithTransform,
  loadPanZoom,
  panZoomControls,
  toolbarButton,
} from "./panzoom";
import { guardDiagramLinks, isModClickOnLink } from "./links";

export interface MermaidSurface {
  /** Root element (.mermaid-block) — append to the host editor. */
  dom: HTMLElement;
  /** Render a diagram source. Keeps the previous SVG when the source errors. */
  render(source: string): Promise<void>;
  dispose(): void;
}

export interface MermaidSurfaceOptions {
  /**
   * Called when the user clicks the diagram (outside the toolbar) to start
   * editing. The live-preview widget moves the cursor into the fence so
   * the fold extension reveals the source.
   */
  onActivate: () => void;
}

/**
 * The editor-agnostic mermaid diagram surface: rendered SVG with pan/zoom,
 * an inline fit/zoom/expand toolbar, the expand overlay round-trip, error
 * fallback to the last good render, and theme-change re-rendering.
 */
export function createMermaidSurface(opts: MermaidSurfaceOptions): MermaidSurface {
  const dom = document.createElement("div");
  dom.className = "mermaid-block";

  const svgContainer = document.createElement("div");
  svgContainer.className = "mermaid-svg-container";
  dom.appendChild(svgContainer);

  // Inner wrapper for panzoom — panzoom transforms this element
  const svgWrapper = document.createElement("div");
  svgWrapper.className = "mermaid-svg-wrapper";
  svgContainer.appendChild(svgWrapper);

  let pzInstance: ReturnType<typeof createPanZoomWithTransform> | null = null;
  let overlayHandle: OverlayHandle | null = null;
  let lastSvg = "";
  let lastRenderedContent = "";
  let disposed = false;

  const inlineToolbar = document.createElement("div");
  inlineToolbar.className = "mermaid-inline-toolbar";
  inlineToolbar.append(
    ...panZoomControls(() => pzInstance, svgContainer).buttons,
    toolbarButton("⤢", "Expand diagram", expand)
  );
  svgContainer.appendChild(inlineToolbar);

  function disposePanZoom(): void {
    if (pzInstance) {
      pzInstance.dispose();
      pzInstance = null;
    }
  }

  // While the wrapper hosts an SVG it is taken out of layout flow (see
  // .has-diagram in skriv.css) so the diagram's natural width cannot inflate
  // the editor content plane. Placeholder/error content goes back in flow
  // and drops the diagram's explicit container height so it sizes naturally.
  function setHostsDiagram(hostsDiagram: boolean): void {
    svgWrapper.classList.toggle("has-diagram", hostsDiagram);
    if (!hostsDiagram) svgContainer.style.height = "";
  }

  /** Fit the diagram to the block's width (never upscaling) and size the
   *  block to it; `center`, a point in diagram coordinates, defaults to the
   *  diagram's middle. */
  function attachPanZoom(center?: { x: number; y: number }): void {
    disposePanZoom();
    // Clear stale CSS transform left by the previous panzoom instance so
    // getBoundingClientRect returns the SVG's natural dimensions.
    svgWrapper.style.transform = "";
    const svgEl = svgWrapper.querySelector("svg");
    if (!svgEl) return;

    const containerWidth = svgContainer.clientWidth;
    const { width: svgWidth, height: svgHeight } = svgEl.getBoundingClientRect();
    if (svgWidth === 0 || svgHeight === 0) return;

    const scale = Math.min(containerWidth / svgWidth, 1);

    // Size container height to fit the scaled diagram (capped at 80vh)
    const fittedHeight = svgHeight * scale + 32;
    const maxHeight = window.innerHeight * 0.8;
    const containerH = Math.min(fittedHeight, maxHeight);
    svgContainer.style.height = `${containerH}px`;

    pzInstance = createPanZoomWithTransform(
      svgWrapper,
      computeTransformForContainer(
        center ?? { x: svgWidth / 2, y: svgHeight / 2 },
        { width: containerWidth, height: containerH },
        scale
      ),
      {
        onClick: (e: Event) => {
          if (overlayHandle || isModClickOnLink(e)) return;
          opts.onActivate();
        },
      }
    );
  }

  // The widget may not be attached/laid out yet when a render resolves
  // (CodeMirror mounts widget DOM after toDOM returns); retry once.
  function attachPanZoomWhenSized(): void {
    if (svgContainer.clientWidth > 0) {
      attachPanZoom();
      return;
    }
    requestAnimationFrame(() => {
      if (!disposed && svgContainer.clientWidth > 0) attachPanZoom();
    });
  }

  function expand(): void {
    if (!pzInstance || !lastSvg) return;

    const transform = pzInstance.getTransform();
    const inlineDims = {
      width: svgContainer.clientWidth,
      height: svgContainer.clientHeight,
    };

    overlayHandle = openOverlay({
      svgHtml: lastSvg,
      initialTransform: transform,
      inlineContainerDimensions: inlineDims,
      // Come back centered where the overlay left off, at the inline fit:
      // the overlay's zoom would make the block jump in height.
      onClose: (overlayTransform, overlayDims) => {
        overlayHandle = null;
        attachPanZoom(computeDiagramCenter(overlayTransform, overlayDims));
      },
    });
  }

  guardDiagramLinks(svgContainer);

  // Empty/error states have no panzoom; handle click directly.
  svgContainer.addEventListener("click", () => {
    if (pzInstance) return;
    opts.onActivate();
  });

  async function render(source: string): Promise<void> {
    if (disposed || source === lastRenderedContent) return;
    disposePanZoom();
    lastRenderedContent = source;

    if (!source.trim()) {
      setHostsDiagram(false);
      svgWrapper.innerHTML = '<div class="mermaid-placeholder">Empty mermaid diagram</div>';
      return;
    }

    const cached = getCachedSvg(source);
    if (cached) {
      setHostsDiagram(true);
      svgWrapper.innerHTML = cached;
      lastSvg = cached;
      attachPanZoomWhenSized();
      return;
    }

    const id = nextDiagramId();
    try {
      // Every SVG this surface shows (fresh, cached, or the last good one)
      // comes from a render that got past here, so panzoom is loaded by the
      // time attachPanZoom or the overlay needs it.
      const [mermaid] = await Promise.all([loadMermaid(), loadPanZoom()]);
      if (disposed || lastRenderedContent !== source) return; // superseded
      const { svg } = await mermaid.render(id, source);
      if (disposed || lastRenderedContent !== source) return; // superseded
      setHostsDiagram(true);
      svgWrapper.innerHTML = svg;
      const svgEl = svgWrapper.querySelector("svg");
      if (svgEl) fixViewBox(svgEl);
      lastSvg = svgWrapper.innerHTML;
      cacheSvg(source, lastSvg);
      attachPanZoomWhenSized();
    } catch (err: unknown) {
      // mermaid leaves its temp render container in <body> when a diagram
      // fails to parse; remove it or invalid diagrams accumulate DOM forever
      document.getElementById(`d${id}`)?.remove();
      if (disposed) return;
      if (lastSvg) {
        setHostsDiagram(true);
        svgWrapper.innerHTML = lastSvg;
        attachPanZoomWhenSized();
      } else {
        setHostsDiagram(false);
        const msg = err instanceof Error ? err.message : "Invalid mermaid syntax";
        const errorDiv = document.createElement("div");
        errorDiv.className = "mermaid-error";
        errorDiv.textContent = msg;
        svgWrapper.replaceChildren(errorDiv);
      }
    }
  }

  const rerender = () => {
    const source = lastRenderedContent;
    lastRenderedContent = "";
    void render(source);
  };
  registerThemeRerender(rerender);

  return {
    dom,
    render,
    dispose() {
      disposed = true;
      if (overlayHandle) {
        overlayHandle.closeWithoutCallback();
        overlayHandle = null;
      }
      disposePanZoom();
      unregisterThemeRerender(rerender);
    },
  };
}
