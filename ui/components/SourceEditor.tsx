import {
  lineNumbers,
  highlightActiveLineGutter,
  drawSelection,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  keymap,
} from "@codemirror/view";
import { EditorState, type Extension } from "@codemirror/state";
import { foldGutter, foldKeymap } from "@codemirror/language";
import { highlightSelectionMatches } from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import { useCodeMirrorEditor } from "../hooks/useCodeMirrorEditor";
import { sharedEditorExtensions, sharedEditorKeymap } from "../utils/editorSetup";
import { sourceMarkdown } from "../markdown/language";
import type { EditorProps } from "../types/editor";

export function sourceExtensions(): Extension {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    foldGutter(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    sharedEditorExtensions(),
    keymap.of([...sharedEditorKeymap, ...foldKeymap]),
    sourceMarkdown,
    oneDark,
  ];
}

export function SourceEditor(props: EditorProps) {
  const containerRef = useCodeMirrorEditor({ ...props, extensions: sourceExtensions });
  return <div ref={containerRef} className="source-editor" />;
}
