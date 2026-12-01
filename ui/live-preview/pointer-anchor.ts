import { EditorSelection, EditorState } from "@codemirror/state";
import type { Extension, SelectionRange, StateEffect } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { posScrollTop } from "../utils/editorPosition";

// Pin offsets by range identity: ScrollTarget keeps the range object unless
// the transaction changes the document, so the scroll handler can recognize
// the requests pinToViewport created.
const pinOffsets = new WeakMap<SelectionRange, number>();

/**
 * Scroll effect that holds `pos` `offset` px below the scroller's top edge
 * through the layout change of the transaction carrying it. The position is
 * placed through the height map (posScrollTop): a line block's start lands
 * exactly, so pinning a block where it already sits moves nothing; a
 * position inside a wrapped line is estimated by its share of the line's
 * text, for source a widget is about to reveal and can't measure yet.
 *
 * Takes effect only where pinScrollHandler is installed; every extension
 * that pins bundles it.
 */
export function pinToViewport(pos: number, offset: number): StateEffect<unknown> {
  const range = EditorSelection.cursor(pos);
  pinOffsets.set(range, offset);
  return EditorView.scrollIntoView(range);
}

/**
 * Applies pinToViewport effects. A scroll target bypasses CodeMirror's own
 * correction, which anchors on the block at the viewport top. Scroll
 * handlers run after the updated layout is measured, so the height map is
 * fresh. Writing scrollTop directly, as CodeMirror's scroll snapshots do,
 * leaves ancestor scrollers alone.
 */
export const pinScrollHandler = EditorView.scrollHandler.of((view, range) => {
  const offset = pinOffsets.get(range);
  if (offset === undefined) return false;
  view.scrollDOM.scrollTop = posScrollTop(view, range.head) - offset;
  return true;
});

/**
 * Keep the clicked text under the pointer (#100). A click that moves the
 * selection into or out of a folded block (a table, a mermaid diagram)
 * swaps the rendered widget for its raw source or back, and the height
 * difference reflows everything below it. CodeMirror anchors scrolling on
 * the block at the top of the viewport, so the line just clicked slides
 * away, often offscreen. Record where the clicked line block sat at
 * mousedown and pin it there in the pointer selection's own transaction.
 *
 * Returns a fresh extension per editor state: the mousedown handler and the
 * transaction extender share the pending pin through a closure.
 */
export function pointerAnchorExtension(): Extension {
  let pending: { pos: number; offset: number } | null = null;

  return [
    pinScrollHandler,
    // Capture phase: runs for every mousedown in the content, including
    // ones a widget handles itself (CodeMirror never sees those), so a pin
    // recorded for an earlier click can never leak into a later selection.
    ViewPlugin.define((view) => {
      const reset = () => {
        pending = null;
      };
      view.contentDOM.addEventListener("mousedown", reset, true);
      return {
        destroy() {
          view.contentDOM.removeEventListener("mousedown", reset, true);
        },
      };
    }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0) return false;
        const { from } = view.lineBlockAtHeight(event.clientY - view.documentTop);
        pending = { pos: from, offset: posScrollTop(view, from) - view.scrollDOM.scrollTop };
        return false;
      },
    }),
    EditorState.transactionExtender.of((tr) => {
      if (!pending || !tr.selection) return null;
      const { pos, offset } = pending;
      pending = null;
      return tr.isUserEvent("select.pointer") ? { effects: pinToViewport(pos, offset) } : null;
    }),
  ];
}
