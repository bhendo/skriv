import type { EditorView } from "@codemirror/view";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNodeRef } from "@lezer/common";
import { pinToViewport } from "./pointer-anchor";

/** Where a widget activation landed: an offset into the widget's source
    text, and the pointer's viewport y. */
interface WidgetHit {
  offset: number;
  clientY: number;
}

/**
 * Move the cursor into a fold widget's source range. The fold extension sees
 * the selection touching the node and reveals the raw markdown in place.
 *
 * The revealed source rarely has the widget's height, so the cursor is
 * pinned to the viewport (#100): with a hit, the clicked character lands
 * under the pointer; without one, the source's first line takes the
 * widget's top edge (kept onscreen). Widget extensions must bundle
 * pinScrollHandler for the pin to apply.
 */
export function focusWidgetSource(view: EditorView, dom: HTMLElement, hit?: WidgetHit): void {
  const pos = Math.min(view.posAtDOM(dom) + (hit?.offset ?? 0), view.state.doc.length);
  const scrollerTop = view.scrollDOM.getBoundingClientRect().top;
  const offset = hit
    ? hit.clientY - scrollerTop
    : Math.max(dom.getBoundingClientRect().top - scrollerTop, 0);
  view.dispatch({
    selection: { anchor: pos },
    effects: pinToViewport(pos, offset),
    userEvent: "select.pointer",
  });
  view.focus();
}

/** Expand a node's range to full lines, as block replace decorations require. */
export function fullLineRange(state: EditorState, node: SyntaxNodeRef): [number, number] {
  return [state.doc.lineAt(node.from).from, state.doc.lineAt(node.to).to];
}
