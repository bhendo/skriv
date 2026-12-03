import {
  EditorView,
  dropCursor,
  highlightSpecialChars,
  placeholder,
  type KeyBinding,
} from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { history, historyKeymap } from "@codemirror/commands";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { appDefaultKeymap } from "./editorKeymap";
import { marginClickExtension } from "./marginClick";
import { searchExtensions } from "./searchHighlight";

/** Editing behaviour both editors share; each mode adds its own around it. */
export function sharedEditorExtensions(): Extension {
  return [
    highlightSpecialChars(),
    history(),
    dropCursor(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    searchExtensions,
    placeholder("Start writing markdown here…"),
    EditorView.lineWrapping,
    marginClickExtension,
  ];
}

/** Key bindings both editors share. searchKeymap is left out: Cmd+F belongs to SearchBar. */
export const sharedEditorKeymap: readonly KeyBinding[] = [
  ...closeBracketsKeymap,
  ...appDefaultKeymap,
  ...historyKeymap,
  ...completionKeymap,
];
