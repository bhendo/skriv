import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  renderTablePreview,
  parseAlignments,
  tableSourceOffset,
  estimateTableHeight,
  DEFAULT_TABLE_LAYOUT,
} from "../../live-preview/tables";

const css = readFileSync(join(import.meta.dirname, "../../theme/skriv.css"), "utf8");

const words = (n: number) => Array.from({ length: n }, (_, k) => `w${k}`).join(" ");

describe("parseAlignments", () => {
  it("maps delimiter cells to alignments", () => {
    expect(parseAlignments("| :--- | :---: | ---: | --- |")).toEqual([
      "left",
      "center",
      "right",
      null,
    ]);
  });

  it("handles delimiter rows without outer pipes", () => {
    expect(parseAlignments(":--- | ---:")).toEqual(["left", "right"]);
  });
});

describe("renderTablePreview", () => {
  const basic = "| Name | Age |\n| --- | ---: |\n| Bob | 42 |";

  it("renders header and body cells", () => {
    const dom = renderTablePreview(basic);
    const ths = dom.querySelectorAll("th");
    const tds = dom.querySelectorAll("td");
    expect(ths).toHaveLength(2);
    expect(ths[0].textContent).toBe("Name");
    expect(tds[0].textContent).toBe("Bob");
    expect(tds[1].textContent).toBe("42");
  });

  it("applies column alignment from the delimiter row", () => {
    const dom = renderTablePreview(basic);
    const tds = dom.querySelectorAll("td");
    expect(tds[0].style.textAlign).toBe("");
    expect(tds[1].style.textAlign).toBe("right");
  });

  it("renders inline markdown in cells without syntax markers", () => {
    const source =
      "| **b** | *i* | `c` | ~~s~~ | [t](https://x.test) |\n| --- | --- | --- | --- | --- |\n| a | b | c | d | e |";
    const dom = renderTablePreview(source);
    const ths = dom.querySelectorAll("th");
    expect(ths[0].querySelector("strong")?.textContent).toBe("b");
    expect(ths[1].querySelector("em")?.textContent).toBe("i");
    expect(ths[2].querySelector("code")?.textContent).toBe("c");
    expect(ths[3].querySelector("s")?.textContent).toBe("s");
    const link = ths[4].querySelector(".cm-table-link");
    expect(link?.textContent).toBe("t");
    // No real anchor — a href would navigate the webview away
    expect(ths[4].querySelector("a")).toBeNull();
  });

  // Whether each column's header and body cells are marked to stay on one line.
  const nowrapCells = (dom: HTMLElement) =>
    [...dom.querySelectorAll("tr")].map((tr) =>
      [...tr.children].map((c) => c.classList.contains("cm-table-nowrap"))
    );
  const prose = words(60);

  it("keeps a short column on one line beside a long one (#178)", () => {
    const dom = renderTablePreview(
      `|  | CC |\n| --- | --- |\n| Run window (UTC) | \`code\` |\n| Notes | ${prose} |`
    );
    expect(nowrapCells(dom)).toEqual([
      [true, false],
      [true, false],
      [true, false],
    ]);
  });

  it("measures a one-line column by what it renders, not its source", () => {
    const link = `[label](https://example.test/${"x".repeat(200)})`;
    const dom = renderTablePreview(`| a | b |\n| --- | --- |\n| ${link} | ${prose} |`);
    expect(nowrapCells(dom)[1]).toEqual([true, false]);
  });

  it("lets columns wrap once there are too many to promise each a line", () => {
    const cells = Array.from({ length: 8 }, (_, k) => `twelve chars${k}`);
    const dom = renderTablePreview(
      `| ${cells.join(" | ")} |\n| ${cells.map(() => "---").join(" | ")} |`
    );
    expect(nowrapCells(dom)[0]).toEqual(cells.map(() => false));
  });

  it("keeps the shortest columns on one line when not all can be", () => {
    const dom = renderTablePreview(
      `| ID | When | Detail |\n| --- | --- | --- |\n| 7 | 2026-11-11 11:29:31 → 2026-11-12 12:37:47 | ${prose} |`
    );
    expect(nowrapCells(dom)[1]).toEqual([true, false, false]);
  });

  // Each row's cell texts, header first.
  const cellTexts = (dom: HTMLElement) =>
    [...dom.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => c.textContent));

  it("keeps an empty cell in its column instead of shifting later cells left", () => {
    const dom = renderTablePreview("| a | b | c |\n| --- | --- | --- |\n| x |  | z |");
    expect(cellTexts(dom)).toEqual([
      ["a", "b", "c"],
      ["x", "", "z"],
    ]);
  });

  it("keeps an empty header cell in its column", () => {
    const dom = renderTablePreview("|  | b |\n| --- | --- |\n| 1 | 2 |");
    expect(cellTexts(dom)).toEqual([
      ["", "b"],
      ["1", "2"],
    ]);
    expect(dom.querySelectorAll("th")).toHaveLength(2);
  });

  it("finds empty cells in rows without outer pipes", () => {
    const dom = renderTablePreview("a | b | c\n--- | --- | ---\nx | | z");
    expect(cellTexts(dom)).toEqual([
      ["a", "b", "c"],
      ["x", "", "z"],
    ]);
  });

  it("keeps a trailing empty cell and escaped pipes inside a cell", () => {
    const dom = renderTablePreview("| a | b |\n| --- | --- |\n| x \\| y |  |");
    expect(cellTexts(dom)[1]).toEqual(["x | y", ""]);
  });

  it("pads short rows and drops excess cells to the header's width (GFM)", () => {
    const dom = renderTablePreview("| a | b |\n| --- | --- |\n| x |\n| 1 | 2 | 3 |");
    expect(cellTexts(dom)).toEqual([
      ["a", "b"],
      ["x", ""],
      ["1", "2"],
    ]);
  });

  it("aligns the cell after an empty one by its own column", () => {
    const dom = renderTablePreview("| a | b |\n| --- | ---: |\n|  | 2 |");
    const tds = dom.querySelectorAll("td");
    expect(tds[1].textContent).toBe("2");
    expect(tds[1].style.textAlign).toBe("right");
  });

  // One-column table around a body cell's source.
  const cell = (content: string) =>
    renderTablePreview(`| a |\n| --- |\n| ${content} |`).querySelector("td")!;

  it("renders a backslash escape as the character it escapes", () => {
    expect(cell("\\*star\\*").textContent).toBe("*star*");
  });

  it("unescapes pipes inside code spans, as GFM does in table cells", () => {
    expect(cell("`x \\| y`").querySelector("code")!.textContent).toBe("x | y");
  });

  it("keeps other escapes literal inside code", () => {
    expect(cell("`a\\*b`").querySelector("code")!.textContent).toBe("a\\*b");
  });

  it("renders an autolink's URL as a link, without its angle brackets", () => {
    const td = cell("<https://a.test>");
    expect(td.textContent).toBe("https://a.test");
    expect([...td.querySelectorAll(".cm-table-link")].map((l) => l.textContent)).toEqual([
      "https://a.test",
    ]);
  });

  it("renders bare URLs as links", () => {
    const td = cell("see https://b.test and www.e.test");
    expect(td.textContent).toBe("see https://b.test and www.e.test");
    expect([...td.querySelectorAll(".cm-table-link")].map((l) => l.textContent)).toEqual([
      "https://b.test",
      "www.e.test",
    ]);
  });

  it("keeps each link's destination in data-href for Mod-click (#127)", () => {
    const td = cell("[t](https://a.test) <https://b.test> www.c.test [r][ref]");
    const links = [...td.querySelectorAll<HTMLElement>(".cm-table-link")];
    expect(links.map((l) => [l.textContent, l.dataset.href])).toEqual([
      ["t", "https://a.test"],
      ["https://b.test", "https://b.test"],
      ["www.c.test", "http://www.c.test"],
      ["r", undefined],
    ]);
  });

  it("shows only a link's or image's label, hiding its destination", () => {
    expect(cell('[t](https://c.test "T")').textContent).toBe("t");
    expect(cell('![alt](d.png "T")').textContent).toBe("alt");
    expect(cell("[r][ref]").textContent).toBe("r");
  });

  it("falls back to raw text when the source is not a table", () => {
    const dom = renderTablePreview("just a paragraph");
    expect(dom.querySelector("table")).toBeNull();
    expect(dom.querySelector("pre")?.textContent).toBe("just a paragraph");
  });
});

// jsdom has no layout, so the caret hit-test APIs are stubbed per test.
describe("tableSourceOffset", () => {
  const source = "| Name | Code |\n| --- | --- |\n| Bob | `x = 42` |";

  function stubCaret(api: "caretPositionFromPoint" | "caretRangeFromPoint", result: object | null) {
    Object.defineProperty(document, api, { configurable: true, value: () => result });
  }

  const clickOn = (target: EventTarget) => ({ target, clientX: 0, clientY: 0 });

  afterEach(() => {
    delete (document as Partial<Document>).caretPositionFromPoint;
    delete (document as Partial<Document>).caretRangeFromPoint;
  });

  it("maps a caret in cell text to the exact source character", () => {
    const dom = renderTablePreview(source);
    const bob = dom.querySelectorAll("td")[0];
    stubCaret("caretPositionFromPoint", { offsetNode: bob.firstChild, offset: 2 });
    expect(tableSourceOffset(dom, clickOn(bob))).toBe(source.indexOf("Bob") + 2);
  });

  it("skips hidden syntax: a caret inside inline code maps past the backtick", () => {
    const dom = renderTablePreview(source);
    const code = dom.querySelector("td code")!;
    stubCaret("caretPositionFromPoint", { offsetNode: code.firstChild, offset: 4 });
    expect(tableSourceOffset(dom, clickOn(code))).toBe(source.indexOf("x = 42") + 4);
  });

  it("uses caretRangeFromPoint where caretPositionFromPoint is missing (WebKit)", () => {
    const dom = renderTablePreview(source);
    const name = dom.querySelector("th")!;
    stubCaret("caretRangeFromPoint", { startContainer: name.firstChild, startOffset: 1 });
    expect(tableSourceOffset(dom, clickOn(name))).toBe(source.indexOf("Name") + 1);
  });

  it("falls back to the clicked cell's start when the caret misses cell text", () => {
    const dom = renderTablePreview(source);
    const td = dom.querySelectorAll("td")[1];
    stubCaret("caretPositionFromPoint", { offsetNode: td, offset: 0 });
    expect(tableSourceOffset(dom, clickOn(td))).toBe(source.indexOf("`x = 42`"));
  });

  it("ignores a caret outside this table", () => {
    const dom = renderTablePreview(source);
    const other = renderTablePreview(source);
    stubCaret("caretPositionFromPoint", {
      offsetNode: other.querySelector("th")!.firstChild,
      offset: 1,
    });
    expect(tableSourceOffset(dom, clickOn(dom.querySelectorAll("td")[0]))).toBe(
      source.indexOf("Bob")
    );
  });

  it("maps a click on an empty cell inside that cell's own pipes", () => {
    const src = "| a | b | c |\n| --- | --- | --- |\n| x |  | z |";
    const dom = renderTablePreview(src);
    const empty = dom.querySelectorAll("td")[1];
    stubCaret("caretPositionFromPoint", { offsetNode: empty, offset: 0 });
    // Between the cell's two spaces.
    expect(tableSourceOffset(dom, clickOn(empty))).toBe(src.lastIndexOf("|  |") + 2);
  });

  it("maps a caret after an unescaped pipe to the right source character", () => {
    const src = "| a |\n| --- |\n| x \\| y |";
    const dom = renderTablePreview(src);
    const td = dom.querySelector("td")!;
    // Rendered "x | y" as separate source slices: "x ", "|", " y".
    stubCaret("caretPositionFromPoint", { offsetNode: td.lastChild, offset: 1 });
    expect(tableSourceOffset(dom, clickOn(td))).toBe(src.lastIndexOf("y"));
  });

  it("falls back to the table start outside any cell", () => {
    const dom = renderTablePreview(source);
    stubCaret("caretPositionFromPoint", null);
    expect(tableSourceOffset(dom, clickOn(dom))).toBe(0);
  });
});

describe("estimateTableHeight", () => {
  const layout = DEFAULT_TABLE_LAYOUT;
  const table = (cells: string[]) =>
    `| ID | Detail |\n| --- | --- |\n${cells.map((c, i) => `| R${i} | ${c} |`).join("\n")}`;

  // Height of a table whose rows add up to `lines` lines of text: 0.8em
  // root padding twice, the outer border, then per row 8px cell padding
  // twice and a border, and 27.2px per line.
  const heightOf = (rows: number, lines: number) =>
    Math.round(1.6 * 16 + 1 + rows * 17 + lines * layout.lineHeight);

  it("estimates an unwrapped table as its padding plus one line per row", () => {
    expect(estimateTableHeight("| A | B |\n| --- | --- |\n| a | b |", layout)).toBe(heightOf(2, 2));
  });

  it("adds a line per wrap of the widest cell in a row", () => {
    const short = estimateTableHeight(table(["short"]), layout);
    const long = estimateTableHeight(table([`\`${words(200)}\``]), layout);
    expect(long - short).toBeGreaterThanOrEqual(5 * layout.lineHeight);
  });

  const labelled = `| K | V |\n| --- | --- |\n| aaaa bbbb cccc dddd | short |\n| x | ${words(40)} |`;

  it("gives a short column its one line and the long one the rest (#178)", () => {
    // Header and label rows take a line each; the long cell wraps to two
    // in what the 19-character label column leaves.
    expect(estimateTableHeight(labelled, layout)).toBe(heightOf(3, 1 + 1 + 2));
  });

  it("stops keeping short columns on one line where the stylesheet does", () => {
    // The @container rule for .cm-table-nowrap and the estimator must flip
    // at the same editor width. Under it, the label column shrinks toward
    // its longest word and wraps.
    const [, minWidth] = /@container \(min-width: (\d+)px\)/.exec(css)!;
    const width = Number(minWidth);
    expect(estimateTableHeight(labelled, { ...layout, width })).toBe(heightOf(3, 1 + 1 + 3));
    expect(estimateTableHeight(labelled, { ...layout, width: width - 1 })).toBe(
      heightOf(3, 1 + 3 + 3)
    );
  });

  it("never wraps inside a word: a table of unbreakable cells scrolls instead", () => {
    const token = "x".repeat(300);
    expect(estimateTableHeight(`| a | b |\n| --- | --- |\n| ${token} | ${token} |`, layout)).toBe(
      heightOf(2, 2)
    );
  });

  it("wraps more in a narrower content column", () => {
    const source = table([words(150)]);
    expect(estimateTableHeight(source, { ...layout, width: 600 })).toBeGreaterThan(
      estimateTableHeight(source, { ...layout, width: 1200 })
    );
  });

  it("measures rendered text only: syntax marks and link URLs take no width", () => {
    const plain = estimateTableHeight(table([words(120)]), layout);
    expect(estimateTableHeight(table([`**${words(120)}**`]), layout)).toBe(plain);
    expect(
      estimateTableHeight(
        table([`[${words(120)}](https://example.test/${"x".repeat(400)})`]),
        layout
      )
    ).toBe(plain);
  });

  it("measures escaped characters without their backslash", () => {
    const escaped = Array.from({ length: 150 }, () => "\\*a").join(" ");
    const plain = Array.from({ length: 150 }, () => "xa").join(" ");
    expect(estimateTableHeight(table([escaped]), layout)).toBe(
      estimateTableHeight(table([plain]), layout)
    );
  });

  it("measures an autolink's URL, which the preview shows", () => {
    const urls = Array.from({ length: 40 }, (_, k) => `<https://x${k}.test>`).join(" ");
    expect(estimateTableHeight(table([urls]), layout)).toBeGreaterThan(
      estimateTableHeight(table(["x"]), layout) + layout.lineHeight
    );
  });

  it("gives a column of cells that render no text one line", () => {
    // An empty-text link renders nothing, so the column's content width is 0.
    expect(estimateTableHeight(table(["[](https://example.test)"]), layout)).toBe(
      estimateTableHeight(table(["x"]), layout)
    );
  });

  it("falls back to one line per source line when the source is not a table", () => {
    expect(estimateTableHeight("not\na table", layout)).toBeCloseTo(1.6 * 16 + 2 * 27.2, 0);
  });
});
