import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { GFM } from "@lezer/markdown";
import { additionalMarkdownSyntaxTags, prosemarkMarkdownSyntaxExtensions } from "@prosemark/core";
import { markdownSyntaxExtensions } from "./parser";

/** Live preview's markdown language: the shared grammar plus ProseMark's highlight tags. */
export const livePreviewMarkdown = markdown({
  codeLanguages: languages,
  extensions: markdownSyntaxExtensions,
});

/**
 * Source mode's markdown language: the same grammar, so it parses exactly what
 * live preview renders (GFM tables, strikethrough, frontmatter, ...), minus
 * additionalMarkdownSyntaxTags. That bundle member defines no nodes; it only
 * retags header and list marks, URLs and fenced code with ProseMark tags that
 * live preview's theme colors and oneDark doesn't.
 */
export const sourceMarkdown = markdown({
  codeLanguages: languages,
  extensions: [
    GFM,
    prosemarkMarkdownSyntaxExtensions.filter((ext) => ext !== additionalMarkdownSyntaxTags),
  ],
});
