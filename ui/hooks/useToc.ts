import { useCallback, useEffect, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import type { TocHeading } from "../types/toc";
import { activeHeadingIndex, editorHeadings, headingsEqual } from "../toc/extract";

const EXTRACT_DEBOUNCE_MS = 200;

interface UseTocOptions {
  getView: () => EditorView | null;
  /** The outline is open. Gates all extraction and listeners. */
  enabled: boolean;
}

interface UseTocResult {
  headings: TocHeading[];
  activeIndex: number;
  navigateToHeading: (heading: TocHeading) => void;
  notifyDocChanged: () => void;
  /** Wire to the editor's onViewReady: a new view or document re-keys the outline. */
  handleViewReady: () => void;
  /** Bumped by handleViewReady, for other hooks that re-key on a new view (useOutlineFit). */
  viewEpoch: number;
}

export function useToc({ getView, enabled }: UseTocOptions): UseTocResult {
  // Bumped on each new view or document (EditorProps.onViewReady).
  const [viewEpoch, setViewEpoch] = useState(0);
  const handleViewReady = useCallback(() => setViewEpoch((n) => n + 1), []);
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const headingsRef = useRef<TocHeading[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const computeActive = useCallback(() => {
    const view = getView();
    const current = headingsRef.current;
    if (!view || current.length === 0) {
      setActiveIndex(-1);
      return;
    }
    const scroller = view.scrollDOM;
    // Bottom rule: sections too short to ever reach the top edge still highlight.
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
      setActiveIndex(current.length - 1);
      return;
    }
    // Reading line 20% down the viewport, translated into height-map
    // (document) coordinates. lineBlockAtHeight works from height estimates,
    // so it resolves positions outside the rendered viewport where coordsAtPos
    // returns null. The 20% offset keeps a just-clicked heading (parked
    // yMargin px below the top by navigateToHeading) counted as active.
    const probeY =
      scroller.getBoundingClientRect().top - view.documentTop + scroller.clientHeight * 0.2;
    const probeBlock = view.lineBlockAtHeight(probeY);
    setActiveIndex(activeHeadingIndex(current, probeBlock.from));
  }, [getView]);

  const extractNow = useCallback(() => {
    const view = getView();
    if (!view) return;
    const next = editorHeadings(view.state);
    if (!headingsEqual(headingsRef.current, next)) {
      // Keep the ref fresh synchronously so the rAF scroll handler never
      // reads positions React hasn't committed yet.
      headingsRef.current = next;
      setHeadings(next);
    }
    computeActive();
  }, [getView, computeActive]);

  // Keystrokes: debounced re-extract from the live document. docVersion only
  // changes on open/reload, so it can't drive this.
  const notifyDocChanged = useCallback(() => {
    if (!enabled) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(extractNow, EXTRACT_DEBOUNCE_MS);
  }, [enabled, extractNow]);

  // New view or document, and tab enable: extract immediately. view.setState
  // on file open fires no update listener, so onChange never covers this path.
  useEffect(() => {
    if (!enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- synchronizing headings from the editor document (external system); headingsEqual prevents cascading updates
    extractNow();
  }, [enabled, viewEpoch, extractNow]);

  // Cleanup-only: clears the pending extract on disable and unmount.
  useEffect(() => () => clearTimeout(debounceRef.current), [enabled]);

  // Scroll-spy, re-bound to each new view.
  useEffect(() => {
    if (!enabled) return;
    const view = getView();
    if (!view) return;
    const scroller = view.scrollDOM;
    let rafId = 0;
    const onScroll = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(computeActive);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(rafId);
    };
  }, [enabled, viewEpoch, getView, computeActive]);

  const navigateToHeading = useCallback(
    (heading: TocHeading) => {
      const view = getView();
      if (!view) return;
      // The list can be up to one debounce interval stale.
      const pos = Math.min(heading.pos, view.state.doc.length);
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 50 }),
      });
      view.focus();
    },
    [getView]
  );

  return { headings, activeIndex, navigateToHeading, notifyDocChanged, handleViewReady, viewEpoch };
}
