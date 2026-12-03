import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { foldableSyntaxFacet } from "@prosemark/core";
import type { SyntaxNode } from "@lezer/common";
import { sourceMarkdownParser } from "../markdown/parser";
import { focusWidgetSource, fullLineRange } from "./fold-widget";
import { pinScrollHandler } from "./pointer-anchor";
import { isModKey } from "../utils/platform";
import { openExternalUrl } from "../utils/openExternal";
import { linkDestination } from "./open-link";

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

// The syntax mark a preview hides under each node that owns one, keyed by
// owner because a mark's visibility depends on it (#110). This follows
// ProseMark's hide specs (defaultHidableSpecs isn't exported), plus an
// autolink's angle brackets, which GFM renders without. EscapeMark is an
// escape's backslash (#108).
const HIDDEN_MARK: Record<string, string> = {
  Emphasis: "EmphasisMark",
  StrongEmphasis: "EmphasisMark",
  InlineCode: "CodeMark",
  Strikethrough: "StrikethroughMark",
  Link: "LinkMark",
  Image: "LinkMark",
  Autolink: "LinkMark",
  Escape: "EscapeMark",
};

// Rendered as link-styled spans: links, and URLs that show as their own text
// (autolinks and bare URLs; a link's destination never renders).
const LINK_NODES = new Set(["Link", "URL"]);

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

/** Visit what a table cell's inline content renders: the source text
    between a node's children, and each child that isn't the mark the node
    hides (HIDDEN_MARK), up to the end of a link's or image's label.
    The renderer and the height estimator both walk cells through this, so
    they agree on what a preview shows. */
function walkInline(
  source: string,
  node: SyntaxNode,
  text: (from: number, to: number) => void,
  child: (child: SyntaxNode) => void
): void {
  // GFM unescapes `\|` anywhere in a cell, even inside code spans, where no
  // Escape node marks it: drop the backslash, keeping every emitted range a
  // verbatim source slice (#108). Searches stay within the range, so a cell
  // walk is linear in the table's size.
  const cellText = (from: number, to: number) => {
    const run = source.slice(from, to);
    let start = 0;
    let i;
    while ((i = run.indexOf("\\|", start)) >= 0) {
      if (i > start) text(from + start, from + i);
      start = i + 1;
    }
    if (start < run.length) text(from + start, to);
  };
  const hidden = HIDDEN_MARK[node.name];
  let pos = node.from;
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.from > pos) cellText(pos, c.from);
    // A `]` mark closes a link's or image's label. Only the label shows: not
    // the destination, title, or reference label after it.
    if (c.name === "LinkMark" && source[c.from] === "]") return;
    if (c.name !== hidden) child(c);
    pos = c.to;
  }
  if (pos < node.to) cellText(pos, node.to);
}

function appendInline(source: string, node: SyntaxNode, parent: HTMLElement): void {
  walkInline(
    source,
    node,
    (from, to) => appendSourceText(source, from, to, parent),
    (child) => parent.appendChild(renderInlineNode(source, child))
  );
}

function renderInlineNode(source: string, node: SyntaxNode): HTMLElement {
  const el = document.createElement(INLINE_TAGS[node.name] ?? "span");
  if (LINK_NODES.has(node.name)) {
    // Styled span, not an anchor — a real href would navigate the webview
    // away from the app on click. Mod-click opens data-href instead.
    el.className = "cm-table-link";
    const href = linkDestination(node, (from, to) => source.slice(from, to));
    if (href) el.dataset.href = href;
  }
  appendInline(source, node, el);
  return el;
}

function renderCell(
  source: string,
  cell: TableCellSlot,
  tag: "th" | "td",
  align: ColumnAlignment
): HTMLTableCellElement {
  const el = document.createElement(tag);
  if (align) el.style.textAlign = align;
  sourceStart.set(el, cell.from);
  if (cell.node) appendInline(source, cell.node, el);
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

/** One cell of a row: its content node (null when the cell is empty) and
    the source offset a click on it maps to (#100). */
interface TableCellSlot {
  node: SyntaxNode | null;
  from: number;
}

interface ParsedTable {
  node: SyntaxNode;
  rows: { header: boolean; cells: TableCellSlot[] }[];
}

/**
 * A row's cells, one per segment between its pipes (#106). lezer emits no
 * TableCell for an empty cell, only the pipes around it, so cells must come
 * from the delimiters. A segment before the first pipe or after the last
 * one holds no cell when it is blank: those are the row's outer pipes.
 */
function rowCells(row: SyntaxNode): TableCellSlot[] {
  const cells: TableCellSlot[] = [];
  let start = row.from;
  let node: SyntaxNode | null = null;
  // An empty cell's click lands just inside its opening pipe.
  const close = (end: number) => cells.push({ node, from: node?.from ?? Math.min(start + 1, end) });
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableCell") {
      node = child;
    } else if (child.name === "TableDelimiter") {
      close(child.from);
      start = child.to;
      node = null;
    }
  }
  close(row.to);
  if (cells.length > 1 && !cells[0].node) cells.shift();
  if (cells.length > 1 && !cells[cells.length - 1].node) cells.pop();
  return cells;
}

/** Parse a table's source into its header and body rows' cells, or null
    if the source no longer parses as a table. Body rows are normalized to
    the header's width as GFM specifies: short rows padded with empty
    cells, excess cells dropped. */
function parseTable(source: string): ParsedTable | null {
  const node = sourceMarkdownParser.parse(source).topNode.getChild("Table");
  if (!node) return null;
  const rows: ParsedTable["rows"] = [];
  let columns = 0;
  for (let row = node.firstChild; row; row = row.nextSibling) {
    if (row.name === "TableHeader") {
      const cells = rowCells(row);
      columns = cells.length;
      rows.push({ header: true, cells });
    } else if (row.name === "TableRow") {
      const cells = rowCells(row);
      rows.push({
        header: false,
        cells: Array.from({ length: columns }, (_, i) => cells[i] ?? { node: null, from: row.to }),
      });
    }
  }
  return { node, rows };
}

/**
 * Render a GFM table's source text to a preview DOM element. Falls back to
 * plain <pre> text if the source no longer parses as a table.
 */
export function renderTablePreview(source: string): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-table-preview";

  const parsed = parseTable(source);
  if (!parsed) {
    const pre = document.createElement("pre");
    pre.textContent = source;
    dom.appendChild(pre);
    return dom;
  }

  // The alignment row is the only TableDelimiter that is a direct child of
  // Table (the `|` separators inside rows belong to TableHeader/TableRow).
  const delimiter = parsed.node.getChild("TableDelimiter");
  const alignments = delimiter ? parseAlignments(source.slice(delimiter.from, delimiter.to)) : [];

  const table = document.createElement("table");
  let tbody: HTMLTableSectionElement | null = null;

  for (const { header, cells } of parsed.rows) {
    const tr = document.createElement("tr");
    cells.forEach((cell, i) => {
      tr.appendChild(renderCell(source, cell, header ? "th" : "td", alignments[i] ?? null));
    });

    if (header) {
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

/** Layout metrics a table preview's rendered height depends on. */
export interface TableLayout {
  /** Width of the content column the table fills (px). */
  width: number;
  fontSize: number;
  lineHeight: number;
  /** Average prose glyph advance (px). */
  charWidth: number;
}

/** The theme's base layout (skriv.css: 16px font, 1.7 line height, 860px
    content column). */
export const DEFAULT_TABLE_LAYOUT: TableLayout = {
  width: 860,
  fontSize: 16,
  lineHeight: 27.2,
  charWidth: 8,
};

// Box metrics from the .cm-table-preview rules in skriv.css (keep in sync).
const CELL_PADDING_X = 24; // 12px each side
const CELL_PADDING_Y = 16; // 8px top and bottom
const BORDER = 1; // collapsed cell borders
const ROOT_PADDING_EM = 1.6; // 0.8em top and bottom
// Inline code renders at 0.9em in a monospace face (~0.6em advance).
const CODE_ADVANCE_EM = 0.54;
// Prose wraps at word boundaries, leaving each line partly unfilled.
const WRAP_FILL = 0.92;
// Header cells are bold, which widens glyphs.
const HEADER_WIDTH_FACTOR = 1.05;

/** Single-line rendered width of an inline node: its walkInline text, with
    inline code at the monospace advance. */
function inlineWidth(source: string, node: SyntaxNode, code: boolean, layout: TableLayout): number {
  const advance = code ? CODE_ADVANCE_EM * layout.fontSize : layout.charWidth;
  let width = 0;
  walkInline(
    source,
    node,
    (from, to) => (width += (to - from) * advance),
    (child) => (width += inlineWidth(source, child, code || child.name === "InlineCode", layout))
  );
  return width;
}

/**
 * Estimate a table preview's rendered height from its source, for
 * CodeMirror's height map before the widget is drawn (#104). Models the
 * browser's auto table layout: each column gets its min-content width
 * (about one character, since cells break words anywhere) plus a share of
 * the remaining width proportional to its single-line content width; each
 * row is as many lines tall as its most-wrapped cell.
 */
export function estimateTableHeight(source: string, layout: TableLayout): number {
  const rootPadding = ROOT_PADDING_EM * layout.fontSize;
  const table = parseTable(source);
  if (!table) return rootPadding + source.split("\n").length * layout.lineHeight;

  const rows = table.rows.map(({ header, cells }) =>
    cells.map(({ node }) =>
      node ? inlineWidth(source, node, false, layout) * (header ? HEADER_WIDTH_FACTOR : 1) : 0
    )
  );
  const columns = Math.max(1, rows[0]?.length ?? 0); // rows share the header's width
  const content = new Array<number>(columns).fill(0);
  for (const cells of rows) cells.forEach((w, c) => (content[c] = Math.max(content[c], w)));
  const total = content.reduce((a, b) => a + b, 0);
  const minimum = layout.charWidth;
  const available = Math.max(
    columns * minimum,
    layout.width - columns * CELL_PADDING_X - (columns + 1) * BORDER
  );
  const widths = content.map((w) =>
    total <= available
      ? (w * available) / (total || 1)
      : minimum + ((available - columns * minimum) * w) / total
  );

  let height = rootPadding + BORDER;
  for (const cells of rows) {
    const lines = Math.max(
      1,
      ...cells.map((w, c) => (w > 0 ? Math.ceil(w / (widths[c] * WRAP_FILL)) : 1))
    );
    height += CELL_PADDING_Y + BORDER + lines * layout.lineHeight;
  }
  return Math.round(height);
}

// The layout estimates are computed with. CodeMirror reads estimates while
// constructing a view, before anything is measured, and never re-estimates
// a block afterwards, so the editor seeds this from its host element first;
// the tracker below then follows the live view's content width.
let layout = DEFAULT_TABLE_LAYOUT;

/** Seed table estimates with the content width `host` will give the editor,
    before the view that renders into it exists. */
export function seedTableLayout(host: HTMLElement): void {
  const style = getComputedStyle(host);
  const maxWidth = parseFloat(style.getPropertyValue("--skriv-editor-max-width"));
  const paddingX = parseFloat(style.getPropertyValue("--skriv-editor-padding-x"));
  const width = Math.min(maxWidth, host.clientWidth - 2 * paddingX);
  if (width > 0) layout = { ...layout, width };
}

const LAYOUT_MEASURE = {};

// Re-reads the layout when the content column's width changes (not on every
// height change, which would add a measure pass while scrolling).
const layoutTracker = ViewPlugin.define((view) => {
  if (typeof ResizeObserver !== "function") return {};
  let width = -1;
  const observer = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    view.requestMeasure({
      key: LAYOUT_MEASURE,
      read: (v): TableLayout => ({
        width,
        fontSize: parseFloat(getComputedStyle(v.contentDOM).fontSize),
        lineHeight: v.defaultLineHeight,
        charWidth: v.defaultCharacterWidth,
      }),
      write: (measured) => {
        if (measured.width > 0) layout = measured;
      },
    });
  });
  observer.observe(view.contentDOM);
  return { destroy: () => observer.disconnect() };
});

class TableWidget extends WidgetType {
  private estimate?: number;

  constructor(readonly source: string) {
    super();
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source;
  }

  // CodeMirror reads this only when a table enters the height map undrawn,
  // so it is computed lazily: ProseMark rebuilds fold widgets on every
  // selection change, and those rebuilt (eq) instances are never asked.
  get estimatedHeight(): number {
    return (this.estimate ??= estimateTableHeight(this.source, layout));
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = renderTablePreview(this.source);
    // Clicking the preview moves the cursor to the clicked spot in the
    // table source, which unfolds the widget back to editable pipe syntax.
    dom.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const link =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-href]") : null;
      if (link && e.button === 0 && isModKey(e) && openExternalUrl(link.dataset.href)) return;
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
  layoutTracker, // keeps estimatedHeight's layout current (#104)
];
