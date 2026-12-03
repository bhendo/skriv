import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { markdownTags } from "@prosemark/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isModKey } from "../utils/platform";

/** Schemes the opener plugin's default scope lets the app hand to the OS. */
const OPENABLE_URL = /^(?:https?|mailto|tel):/i;

/**
 * Where a `Link` or `URL` node points: an inline link's `URL` child, or a
 * `URL` node's own text. Undefined for reference links, whose destination
 * lives elsewhere. `slice` reads source text by position.
 */
export function linkDestination(
  node: SyntaxNode,
  slice: (from: number, to: number) => string
): string | undefined {
  const url = node.name === "Link" ? node.getChild("URL") : node;
  if (!url) return undefined;
  const text = slice(url.from, url.to);
  // A link or image destination is used as written, minus optional <>.
  const parent = url.parent?.name;
  if (parent === "Link" || parent === "Image") return text.replace(/^<(.*)>$/, "$1");
  // Autolinks and bare URLs follow GFM: www. gets http://, an address mailto:.
  if (/^www\./i.test(text)) return `http://${text}`;
  if (!text.includes(":") && text.includes("@")) return `mailto:${text}`;
  return text;
}

/** Where the link or bare URL at `pos` points; undefined off a link. */
export function linkUrlAt(state: EditorState, pos: number): string | undefined {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
  while (node && node.name !== "URL" && node.name !== "Link") node = node.parent;
  return node ? linkDestination(node, (from, to) => state.sliceDoc(from, to)) : undefined;
}

/**
 * Open `url` in its default app when its scheme is one the app may open.
 * Returns whether it did, so a caller can fall back to its own click handling.
 */
export function openExternalUrl(url: string | undefined): boolean {
  if (!url || !OPENABLE_URL.test(url)) return false;
  openUrl(url).catch((err: unknown) => console.error(`Failed to open ${url}:`, err));
  return true;
}

/** Mark the modifier on the editor so the theme can show a pointer over links. */
function trackModKey(event: MouseEvent | KeyboardEvent, view: EditorView): void {
  view.dom.classList.toggle("cm-mod-held", isModKey(event));
}

/**
 * Cmd-click (Ctrl-click off macOS) opens a rendered link or bare URL in the
 * default browser (#127); a plain click places the cursor, revealing the
 * source to edit. Replaces ProseMark's clickLinkExtension, which opens on
 * every click through window.open, which the Tauri webview drops.
 */
export const modClickLinkExtension = [
  // Class URL tokens so a click can tell it landed on one, as ProseMark did.
  syntaxHighlighting(HighlightStyle.define([{ tag: markdownTags.linkURL, class: "cm-url" }])),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0 || !isModKey(event) || !(event.target instanceof Element)) {
        return false;
      }
      const link = event.target.closest(".cm-rendered-link, .cm-url");
      if (!link || !openExternalUrl(linkUrlAt(view.state, view.posAtDOM(link)))) return false;
      // Handled: CodeMirror would otherwise add a cursor at the click.
      event.preventDefault();
      return true;
    },
  }),
  // Key events cover a still pointer while the editor has focus; mousemove
  // covers pressing the key elsewhere and then hovering.
  EditorView.domEventObservers({
    keydown: trackModKey,
    keyup: trackModKey,
    mousemove: trackModKey,
  }),
  // ProseMark gives links and URLs a pointer, promising that a plain click
  // opens them. Show it only while the modifier is held.
  EditorView.theme({
    ".cm-line .cm-rendered-link, .cm-line .cm-url": { cursor: "text" },
    "&.cm-mod-held .cm-line .cm-rendered-link, &.cm-mod-held .cm-line .cm-url, &.cm-mod-held .cm-table-link":
      { cursor: "pointer" },
  }),
];
