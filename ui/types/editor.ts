import type { EditorView } from "@codemirror/view";

export interface EditorHandle {
  getCodeMirrorView: () => EditorView | null;
}
