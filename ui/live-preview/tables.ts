import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { foldableSyntaxFacet } from "@prosemark/core";
import type { SyntaxNode } from "@lezer/common";
import { sourceMarkdownParser } from "../markdown/parser";
import { focusWidgetSource, fullLineRange } from "./fold-widget";
import { pinScrollHandler } from "./pointer-anchor";

// Source offset (into the table's source text) where each rendered text node
// and cell starts. Every text node in a preview is a verbatim slice of the
// source, so a caret offset inside one maps back to the exact source
// character (#100).
const sourceStart = new WeakMap<Node, number>();

// The shared standalone parser lets the widget render from the table's source
// text alone (a pure source → DOM function, unit-testable without an editor
// instance), with cell content parsing identically inside and outside tables.

export type ColumnAlignment = "left" | "center" | "right" | null;

/** Parse a GFM delimiter row (`| :--- | ---: |`) into per-column alignment. */
export function parseAlignments(delimiterRow: string): ColumnAlignment[] {
  return delimiterRow
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0)
    .map((cell) => {
      const left = cell.startsWith(":");
      const right = cell.endsWith(":");
      if (left && right) return "center";
      if (right) return "right";
      if (left) return "left";
      return null;
    });
}

// Syntax-only nodes skipped when rendering inline content. URL is included
// because link previews show the link text, not the destination.
const SKIPPED_NODES = new Set([
  "EmphasisMark",
  "CodeMark",
  "LinkMark",
  "StrikethroughMark",
  "URL",
  "LinkTitle",
]);

const INLINE_TAGS: Record<string, string> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  InlineCode: "code",
  Strikethrough: "s",
};

function appendSourceText(source: string, from: number, to: number, parent: HTMLElement): void {
  const text = document.createTextNode(source.slice(from, to));
  sourceStart.set(text, from);
  parent.appendChild(text);
}

function appendInline(
  source: string,
  container: SyntaxNode,
  from: number,
  to: number,
  parent: HTMLElement
): void {
  let pos = from;
  for (let child = container.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue;
    if (child.from > pos) {
      appendSourceText(source, pos, child.from, parent);
    }
    if (!SKIPPED_NODES.has(child.name)) {
      parent.appendChild(renderInlineNode(source, child));
    }
    pos = child.to;
  }
  if (pos < to) {
    appendSourceText(source, pos, to, parent);
  }
}

function renderInlineNode(source: string, node: SyntaxNode): HTMLElement {
  const el = document.createElement(INLINE_TAGS[node.name] ?? "span");
  if (node.name === "Link") {
    // Styled span, not an anchor — a real href would navigate the webview
    // away from the app on click.
    el.className = "cm-table-link";
  }
  appendInline(source, node, node.from, node.to, el);
  return el;
}

function renderCell(
  source: string,
  cell: SyntaxNode,
  tag: "th" | "td",
  align: ColumnAlignment
): HTMLTableCellElement {
  const el = document.createElement(tag);
  if (align) el.style.textAlign = align;
  sourceStart.set(el, cell.from);
  appendInline(source, cell, cell.from, cell.to, el);
  return el;
}

function caretFromPoint(x: number, y: number): { node: Node; offset: number } | null {
  // caretPositionFromPoint is the standard; WebKit (the macOS webview) long
  // shipped only caretRangeFromPoint.
  if (typeof document.caretPositionFromPoint === "function") {
    const caret = document.caretPositionFromPoint(x, y);
    return caret ? { node: caret.offsetNode, offset: caret.offset } : null;
  }
  if (typeof document.caretRangeFromPoint === "function") {
    const range = document.caretRangeFromPoint(x, y);
    return range ? { node: range.startContainer, offset: range.startOffset } : null;
  }
  return null;
}

/**
 * Resolve a click on a table preview to an offset into the table's source
 * text: the exact character under the pointer when the caret lands in cell
 * text, else the start of the clicked cell, else the start of the table.
 */
export function tableSourceOffset(
  dom: HTMLElement,
  event: Pick<MouseEvent, "target" | "clientX" | "clientY">
): number {
  const caret = caretFromPoint(event.clientX, event.clientY);
  if (caret?.node.nodeType === Node.TEXT_NODE && dom.contains(caret.node)) {
    const start = sourceStart.get(caret.node);
    if (start !== undefined) return start + caret.offset;
  }
  const cell = event.target instanceof Element ? event.target.closest("td, th") : null;
  return (cell && dom.contains(cell) ? sourceStart.get(cell) : undefined) ?? 0;
}

/**
 * Render a GFM table's source text to a preview DOM element. Falls back to
 * plain <pre> text if the source no longer parses as a table.
 */
export function renderTablePreview(source: string): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-table-preview";

  const tree = sourceMarkdownParser.parse(source);
  const tableNode = tree.topNode.getChild("Table");
  if (!tableNode) {
    const pre = document.createElement("pre");
    pre.textContent = source;
    dom.appendChild(pre);
    return dom;
  }

  // The alignment row is the only TableDelimiter that is a direct child of
  // Table (the `|` separators inside rows belong to TableHeader/TableRow).
  const delimiter = tableNode.getChild("TableDelimiter");
  const alignments = delimiter ? parseAlignments(source.slice(delimiter.from, delimiter.to)) : [];

  const table = document.createElement("table");
  let tbody: HTMLTableSectionElement | null = null;

  for (let row = tableNode.firstChild; row; row = row.nextSibling) {
    const isHeader = row.name === "TableHeader";
    if (!isHeader && row.name !== "TableRow") continue;

    const tr = document.createElement("tr");
    let i = 0;
    for (let cell = row.firstChild; cell; cell = cell.nextSibling) {
      if (cell.name !== "TableCell") continue;
      tr.appendChild(renderCell(source, cell, isHeader ? "th" : "td", alignments[i] ?? null));
      i++;
    }

    if (isHeader) {
      const thead = document.createElement("thead");
      thead.appendChild(tr);
      table.appendChild(thead);
    } else {
      if (!tbody) {
        tbody = document.createElement("tbody");
        table.appendChild(tbody);
      }
      tbody.appendChild(tr);
    }
  }

  dom.appendChild(table);
  return dom;
}

class TableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = renderTablePreview(this.source);
    // Clicking the preview moves the cursor to the clicked spot in the
    // table source, which unfolds the widget back to editable pipe syntax.
    dom.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusWidgetSource(view, dom, { offset: tableSourceOffset(dom, e), clientY: e.clientY });
    });
    return dom;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * Renders GFM tables as HTML previews. The fold driver only calls
 * buildDecorations while the selection is outside the node, so cursor entry
 * reveals the raw pipe syntax without any guard here.
 */
export const tablePreviewExtension = [
  foldableSyntaxFacet.of({
    nodePath: "Table",
    buildDecorations: (state, node) => {
      const [from, to] = fullLineRange(state, node);
      const source = state.doc.sliceString(from, to);
      return Decoration.replace({ widget: new TableWidget(source), block: true }).range(from, to);
    },
  }),
  pinScrollHandler, // applies focusWidgetSource's pin
];
