import { describe, it, expect, afterEach } from "vitest";
import { renderTablePreview, parseAlignments, tableSourceOffset } from "../../live-preview/tables";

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

  it("falls back to the table start outside any cell", () => {
    const dom = renderTablePreview(source);
    stubCaret("caretPositionFromPoint", null);
    expect(tableSourceOffset(dom, clickOn(dom))).toBe(0);
  });
});
