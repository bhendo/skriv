import { EditorState, type EditorStateConfig } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";

/**
 * `EditorState.create` with the whole document parsed, for code that reads
 * `syntaxTree(state)`. A new state parses for only 20 ms, which a starved
 * test worker can use up before a one-line document is done (#92, #121).
 * `ensureSyntaxTree` finishes the parse, but `syntaxTree(state)` keeps
 * returning the tree the state was created with; an empty update takes the
 * finished one, as CodeMirror's `forceParsing` does for a view.
 */
export function parsedState(config: EditorStateConfig): EditorState {
  const created = EditorState.create(config);
  const length = created.doc.length;
  if (!ensureSyntaxTree(created, length, 5_000)) throw new Error("parse did not finish");
  const state = created.update({}).state;
  if (syntaxTree(state).length !== length) throw new Error("finished parse not taken up");
  return state;
}
