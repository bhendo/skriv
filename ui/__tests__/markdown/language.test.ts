// @vitest-environment node
import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { highlightTree } from "@lezer/highlight";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { livePreviewMarkdown, sourceMarkdown } from "../../markdown/language";

function parse(doc: string, language: Extension) {
  const state = EditorState.create({ doc, extensions: [language] });
  const tree = ensureSyntaxTree(state, state.doc.length, 5_000);
  if (!tree) throw new Error("parse did not finish");
  return tree;
}

function nodeNames(doc: string, language: Extension): Set<string> {
  const names = new Set<string>();
  parse(doc, language).iterate({ enter: (node) => void names.add(node.name) });
  return names;
}

/** The source text oneDark colors, one entry per highlighted range. */
function oneDarkColored(doc: string, language: Extension): string[] {
  const colored: string[] = [];
  highlightTree(parse(doc, language), oneDarkHighlightStyle, (from, to) =>
    colored.push(doc.slice(from, to))
  );
  return colored;
}

describe.each([
  ["sourceMarkdown", sourceMarkdown],
  ["livePreviewMarkdown", livePreviewMarkdown],
])("%s", (_name, language) => {
  it("parses GFM tables and strikethrough", () => {
    const names = nodeNames("| a | b |\n| - | - |\n| 1 | 2 |\n\n~~gone~~\n", language);
    expect(names).toContain("Table");
    expect(names).toContain("Strikethrough");
  });

  it("parses YAML frontmatter as frontmatter, not a rule and a setext heading", () => {
    expect(nodeNames("---\ntitle: x\n---\n\nBody\n", language)).toContain("Frontmatter");
  });
});

describe("sourceMarkdown highlighting", () => {
  // Live preview retags these marks for its own theme; oneDark only colors
  // the standard tags, so source mode must keep them.
  const doc = "# Title\n\n- item\n\n<https://a.test>\n";

  it("keeps oneDark colors on heading marks, list markers and URLs", () => {
    const colored = oneDarkColored(doc, sourceMarkdown);
    expect(colored).toContain("#");
    expect(colored).toContain("-");
    expect(colored).toContain("https://a.test");
  });

  it("differs from live preview, whose tags oneDark doesn't color", () => {
    expect(oneDarkColored(doc, livePreviewMarkdown)).not.toContain("#");
  });
});
