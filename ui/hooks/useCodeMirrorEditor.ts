import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { EditorView } from "@codemirror/view";
import { Compartment, EditorState, type EditorSelection, type Extension } from "@codemirror/state";
import type { EditorProps } from "../types/editor";
import { holdScrollAnchor } from "../utils/editorPosition";
import { useLatestRef } from "./useLatestRef";

/**
 * `readOnly` alone only stops typing and other DOM input: commands such as
 * the formatting keys, list indent, Replace, and a task checkbox's click
 * dispatch their changes directly, so the change filter refuses those too.
 */
function readOnlyExtension(readOnly: boolean): Extension {
  return readOnly ? [EditorState.readOnly.of(true), EditorState.changeFilter.of(() => false)] : [];
}

interface CodeMirrorEditorOptions extends EditorProps {
  /** The mode's extensions, built fresh for every new state. */
  extensions: () => Extension;
  /** Runs on the container just before the view is built. */
  beforeMount?: (container: HTMLDivElement) => void;
}

/**
 * Mounts a CodeMirror view for one editor mode and keeps it in step with the
 * shell. The returned ref goes on the container element.
 */
export function useCodeMirrorEditor({
  defaultValue,
  docVersion,
  onChange,
  readOnly = false,
  restorePosition,
  viewRef,
  onViewReady,
  extensions,
  beforeMount,
}: CodeMirrorEditorOptions): RefObject<HTMLDivElement | null> {
  const containerRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useLatestRef(onChange);
  const onViewReadyRef = useLatestRef(onViewReady);
  const readOnlyRef = useLatestRef(readOnly);
  const [readOnlyCompartment] = useState(() => new Compartment());

  const createState = useCallback(
    (doc: string, selection?: EditorSelection) =>
      EditorState.create({
        doc,
        selection,
        extensions: [
          extensions(),
          readOnlyCompartment.of(readOnlyExtension(readOnlyRef.current)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current();
          }),
        ],
      }),
    [extensions, onChangeRef, readOnlyRef, readOnlyCompartment]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    beforeMount?.(container);
    const view = new EditorView({
      state: createState(defaultValue, restorePosition?.selection),
      parent: container,
      // Anchor the carried-over top block, not the cursor: same content
      // stays visible even when the cursor is off-screen. holdScrollAnchor
      // then applies the fractional depth into that block once real
      // heights are measured.
      scrollTo: restorePosition
        ? EditorView.scrollIntoView(restorePosition.anchor.from, { y: "start" })
        : undefined,
    });
    viewRef.current = view;
    let cancelHold: (() => void) | undefined;
    if (restorePosition) {
      view.focus();
      cancelHold = holdScrollAnchor(view, restorePosition.anchor);
    }
    onViewReadyRef.current?.();

    return () => {
      cancelHold?.();
      view.destroy();
      if (viewRef.current === view) viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only create editor on mount
  }, []);

  // Swap the buffer when the shell replaces the document (file open /
  // external reload). Keyed on docVersion, not the document string: a save
  // echoes the saved string back through defaultValue, and a string
  // comparison would misread that as a new document whenever a keystroke
  // outran the write. setState reuses the view and its DOM, and drops undo
  // history so Cmd+Z can't restore the previous file. The mount picks up the
  // current version, so this acts only on later bumps.
  const appliedVersionRef = useRef(docVersion);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedVersionRef.current === docVersion) return;
    appliedVersionRef.current = docVersion;
    view.setState(createState(defaultValue));
    onViewReadyRef.current?.();
  }, [viewRef, docVersion, defaultValue, createState, onViewReadyRef]);

  // A new state picks readOnly up as it is built; this follows a change to
  // the current one (Save As of an S3 document).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.readOnly === readOnly) return;
    view.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension(readOnly)) });
  }, [viewRef, readOnly, readOnlyCompartment]);

  return containerRef;
}
