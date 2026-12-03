import { openExternalUrl } from "../utils/openExternal";
import { isModKey } from "../utils/platform";

/** The `<a>` a mermaid `click X href` node renders, when `e` landed in one. */
function diagramLink(e: Event): Element | null {
  return e.target instanceof Element ? e.target.closest("a") : null;
}

/** Mermaid sets only `xlink:href`; `href.baseVal` reads either form. */
function linkHref(link: Element): string | undefined {
  return link instanceof SVGAElement ? link.href.baseVal : undefined;
}

/** A Mod-press on a diagram link opens the link instead of starting an edit. */
export function isModClickOnLink(e: Event): boolean {
  return e instanceof MouseEvent && isModKey(e) && diagramLink(e) !== null;
}

/**
 * Stop diagram links from navigating the webview (#129). Mermaid renders a
 * `click X href "…"` node as an SVG anchor (dropping `_blank` in strict
 * mode), and following it replaces the app along with any unsaved edits.
 * A plain click is left to the host; Mod-click opens the link in its default
 * app, as editor links do (#127).
 */
export function guardDiagramLinks(container: HTMLElement): void {
  container.addEventListener(
    "click",
    (e) => {
      const link = diagramLink(e);
      if (!link) return;
      e.preventDefault();
      if (isModKey(e)) openExternalUrl(linkHref(link));
    },
    // Capture: cancel the navigation before anything inside can stop the event.
    true
  );
}
