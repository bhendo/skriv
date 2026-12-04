// @vitest-environment node
import { describe, it, expect } from "vitest";
import { outlineEntries } from "../../toc/outline";
import type { TocHeading } from "../../types/toc";

/** Headings at these levels, named by position. */
function headings(...levels: number[]): TocHeading[] {
  return levels.map((level, i) => ({ level, text: `H${i}`, pos: i * 10 }));
}

/** Each entry as "text@depth". */
function shape(list: TocHeading[]): string[] {
  return outlineEntries(list).map((e) => `${e.heading.text}@${e.depth}`);
}

describe("outlineEntries", () => {
  it("leaves out a single top-level title", () => {
    expect(shape(headings(1, 2, 3, 2))).toEqual(["H1@0", "H2@1", "H3@0"]);
  });

  it("indents from the highest level the file uses below its title", () => {
    // issues.md: one #, one ## and many ###. Every ### stays listed.
    expect(shape(headings(1, 2, 3, 3, 3))).toEqual(["H1@0", "H2@1", "H3@1", "H4@1"]);
    // No ## at all: the ### sit flush left
    expect(shape(headings(1, 3, 4))).toEqual(["H1@0", "H2@1"]);
  });

  it("keeps every # when there is more than one", () => {
    expect(shape(headings(1, 2, 1, 2))).toEqual(["H0@0", "H1@1", "H2@0", "H3@1"]);
  });

  it("keeps the full list's indexes, which the active index counts in", () => {
    expect(outlineEntries(headings(1, 2, 2)).map((e) => e.index)).toEqual([1, 2]);
  });

  it("lists nothing for a document with only a title, or no headings", () => {
    expect(outlineEntries(headings(1))).toEqual([]);
    expect(outlineEntries([])).toEqual([]);
  });
});
