import { useEffect, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { cssPx, outlineListWidth, outlineSize } from "../utils/layoutRoom";

/** The room right of the text: from its last column to the editor area's edge. */
function marginRoom(view: EditorView): number {
  const content = view.contentDOM;
  const textRight = content.getBoundingClientRect().right - cssPx(content, "padding-right");
  return view.scrollDOM.getBoundingClientRect().right - textRight;
}

/**
 * Whether the outline's list fits in the editor's right margin, and how wide
 * it is there (#164): its width, null where it doesn't fit and the ticks show
 * instead, or undefined until first measured. Measured from the laid-out
 * text, so source mode's gutter counts, and again whenever the scroller
 * resizes: the window, Files docking, a scrollbar appearing.
 */
export function useOutlineFit({
  getView,
  enabled,
  viewEpoch,
}: {
  getView: () => EditorView | null;
  /** The outline is open. Nothing is measured while it's closed. */
  enabled: boolean;
  /** Bumped on each new view or document (useToc's), which is measured afresh. */
  viewEpoch: number;
}): number | null | undefined {
  const [listWidth, setListWidth] = useState<number | null | undefined>(undefined);

  // The observer reports once as soon as it starts, then on each resize.
  // Its report renders after that frame's paint, so the outline can trail a
  // resize by a frame. flushSync would close that gap, but it flushes every
  // pending update inside the observer's callback, and the layout that
  // follows sets off "ResizeObserver loop" errors.
  useEffect(() => {
    if (!enabled) return;
    const view = getView();
    if (!view) return;
    const size = outlineSize(view.contentDOM);
    const observer = new ResizeObserver(() =>
      setListWidth(outlineListWidth(marginRoom(view), size))
    );
    observer.observe(view.scrollDOM);
    return () => observer.disconnect();
  }, [enabled, viewEpoch, getView]);

  return listWidth;
}
