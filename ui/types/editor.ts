import type { RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import type { EditorPosition } from "../utils/editorPosition";

/** Props shared by both editor modes (LivePreviewEditor, SourceEditor). */
export interface EditorProps {
  defaultValue: string;
  /** Shell document version: the editor resets its buffer only when this changes. */
  docVersion: number;
  onChange: () => void;
  /**
   * Refuse every change to the document (#180: S3 documents), while the
   * cursor still moves and reveals syntax. Can change without a new
   * docVersion: Save As moves an S3 document to a local file.
   */
  readOnly?: boolean;
  /** Position carried over from the editor this one replaces. */
  restorePosition?: EditorPosition | null;
  /** App-owned; holds the live view while this editor is mounted. */
  viewRef: RefObject<EditorView | null>;
  /**
   * The view's state just started over: a new view on mount (a source-mode
   * toggle, and StrictMode's remount), or a replaced document. Anything kept in
   * CodeMirror state, like the search query, is gone and must be re-applied
   * (#124). Fired from the editor's own effects, which a parent effect keyed
   * on sourceMode can't match under StrictMode.
   */
  onViewReady?: () => void;
}
