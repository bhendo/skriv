import { parser, GFM } from "@lezer/markdown";
import type { MarkdownExtension } from "@lezer/markdown";
import { prosemarkMarkdownSyntaxExtensions } from "@prosemark/core";

/**
 * Syntax extensions behind every parse of the document: both editors'
 * languages (ui/markdown/language.ts) and the standalone parser, so
 * source-analysis code (table previews, outline extraction) can never
 * disagree with what the editors show.
 */
export const markdownSyntaxExtensions: MarkdownExtension = [GFM, prosemarkMarkdownSyntaxExtensions];

/** Standalone parser for pure source → data functions, no editor required. */
export const sourceMarkdownParser = parser.configure(markdownSyntaxExtensions);
