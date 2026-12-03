import { describe, it, expect, vi, afterEach } from "vitest";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { openUrl } from "@tauri-apps/plugin-opener";
import { livePreviewMarkdown } from "../../markdown/language";
import { linkUrlAt, openExternalUrl } from "../../live-preview/open-link";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.mocked(openUrl).mockClear();
});

/** The URL linkUrlAt finds inside `doc` at the first occurrence of `at`. */
function urlAt(doc: string, at: string): string | undefined {
  const state = EditorState.create({ doc, extensions: [livePreviewMarkdown] });
  ensureSyntaxTree(state, doc.length, 5000);
  const pos = doc.indexOf(at);
  expect(pos).toBeGreaterThanOrEqual(0);
  return linkUrlAt(state, pos);
}

describe("linkUrlAt", () => {
  it("finds an inline link's destination from anywhere in the link", () => {
    const doc = "see [the **docs** page](https://a.test/x) now";
    expect(urlAt(doc, "[the")).toBe("https://a.test/x");
    expect(urlAt(doc, "docs")).toBe("https://a.test/x");
    expect(urlAt(doc, "a.test")).toBe("https://a.test/x");
  });

  it("drops a destination's angle brackets and ignores its title", () => {
    expect(urlAt('[a](<https://b.test/a b> "T")', "a]")).toBe("https://b.test/a b");
    expect(urlAt("![alt](<https://b.test/i.png>)", "b.test")).toBe("https://b.test/i.png");
  });

  it("reads bare URLs and autolinks as written", () => {
    expect(urlAt("go to https://c.test now", "c.test")).toBe("https://c.test");
    expect(urlAt("go to <https://d.test> now", "d.test")).toBe("https://d.test");
  });

  it("completes GFM www. and email autolinks", () => {
    expect(urlAt("go to www.e.test now", "www")).toBe("http://www.e.test");
    expect(urlAt("mail me@f.test now", "me@")).toBe("mailto:me@f.test");
    expect(urlAt("mail <me@f.test> now", "me@")).toBe("mailto:me@f.test");
  });

  it("is undefined off a link and for reference links", () => {
    expect(urlAt("plain words", "words")).toBeUndefined();
    expect(urlAt("[ref link][r]\n\n[r]: https://g.test\n", "ref")).toBeUndefined();
  });
});

describe("openExternalUrl", () => {
  it("opens the schemes the opener's default scope allows", () => {
    for (const url of ["https://a.test", "http://a.test", "mailto:me@a.test", "tel:+15555550100"]) {
      expect(openExternalUrl(url)).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(url);
    }
  });

  it("leaves relative paths and other schemes alone", () => {
    for (const url of ["other.md", "#heading", "file:///etc/hosts", "javascript:alert(1)", ""]) {
      expect(openExternalUrl(url)).toBe(false);
    }
    expect(openExternalUrl(undefined)).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });
});
