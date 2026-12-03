import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import type { TocHeading } from "../types/toc";

/**
 * How long editorHeadings may spend finishing the editor's parse. Whatever
 * it parses stays parsed; past the budget (a document of several MB) the
 * outline shows the headings parsed so far, and the next pause continues.
 */
const PARSE_BUDGET_MS = 1000;

const HEADING_NODE = /^(?:ATX|Setext)Heading([1-6])$/;

/** Subtrees that can never contain a heading — pruned from the tree walk. */
const HEADING_FREE_NODE = /^(?:Paragraph|FencedCode|CodeBlock|HTMLBlock|Table)$/;

/** Heading source minus its HeaderMark ranges (leading/closing #s, setext underline). */
function headingText(state: EditorState, node: SyntaxNode): string {
  let text = "";
  let cursor = node.from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "HeaderMark") {
      text += state.sliceDoc(cursor, child.from);
      cursor = child.to;
    }
  }
  text += state.sliceDoc(cursor, node.to);
  return text.trim();
}

/**
 * The h1-h6 headings of an editor's document, read from the editor's own
 * syntax tree (#119): it is incremental and usually complete already, so the
 * outline costs a tree walk per typing pause instead of a full re-parse.
 * Headings inside code blocks are excluded by the grammar; headings nested
 * in blockquotes or lists are included because the editor renders them as
 * headings.
 */
export function editorHeadings(state: EditorState): TocHeading[] {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) ?? syntaxTree(state);
  const headings: TocHeading[] = [];
  tree.iterate({
    enter(node) {
      const match = HEADING_NODE.exec(node.name);
      if (match) {
        headings.push({
          level: Number(match[1]),
          text: headingText(state, node.node),
          pos: node.from,
        });
        return false; // headingText already consumed the inline children
      }
      if (HEADING_FREE_NODE.test(node.name)) return false;
    },
  });
  return headings;
}

export function headingsEqual(a: TocHeading[], b: TocHeading[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].level !== b[i].level || a[i].text !== b[i].text || a[i].pos !== b[i].pos) return false;
  }
  return true;
}

/** Index of the heading whose section contains topPos: the last heading at or before it. */
export function activeHeadingIndex(headings: TocHeading[], topPos: number): number {
  let active = -1;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].pos > topPos) break;
    active = i;
  }
  return active;
}
