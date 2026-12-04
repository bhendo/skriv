import type { TocHeading } from "../types/toc";

export interface OutlineEntry {
  heading: TocHeading;
  /** The heading's index in the full list, which the outline's active index counts in. */
  index: number;
  /** Indent steps below the highest level the outline shows. */
  depth: number;
}

/**
 * The outline's entries (#156): every heading except a document's single
 * top-level title (one `#`), indented from the highest level that remains.
 * Levels come from what the document uses, so a file with one `#`, one `##`
 * and fifty `###` lists all 51 below its title, the `##` flush left.
 */
export function outlineEntries(headings: readonly TocHeading[]): OutlineEntry[] {
  const hasTitle = headings.filter((h) => h.level === 1).length === 1;
  const shown = headings
    .map((heading, index) => ({ heading, index }))
    .filter(({ heading }) => !(hasTitle && heading.level === 1));
  const top = Math.min(...shown.map(({ heading }) => heading.level));
  return shown.map((entry) => ({ ...entry, depth: entry.heading.level - top }));
}
