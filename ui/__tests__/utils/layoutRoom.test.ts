import { describe, it, expect, afterEach } from "vitest";
import {
  cssPx,
  filesFit,
  filesSize,
  outlineListWidth,
  outlineSize,
  type OutlineSize,
} from "../../utils/layoutRoom";

const OUTLINE: OutlineSize = { min: 150, max: 200, inset: 16, gap: 32 };

describe("outlineListWidth", () => {
  it("grows to its widest where the margin has room to spare", () => {
    expect(outlineListWidth(400, OUTLINE)).toBe(200);
  });

  it("takes what the margin leaves after the inset and the gap", () => {
    // 1440 px window, 1024 px column: 208 px right of the text
    expect(outlineListWidth(208, OUTLINE)).toBe(160);
  });

  it("fits at exactly its narrowest", () => {
    expect(outlineListWidth(198, OUTLINE)).toBe(150);
  });

  it("gives way to the ticks below its narrowest", () => {
    // 1200 px window, 860 px column: 170 px right of the text
    expect(outlineListWidth(170, OUTLINE)).toBeNull();
    expect(outlineListWidth(197.5, OUTLINE)).toBeNull();
  });

  it("rounds a fractional room down to whole pixels", () => {
    expect(outlineListWidth(217.5, OUTLINE)).toBe(169);
  });
});

describe("filesFit", () => {
  const size = { files: 256, column: 860, paddingX: 60 };

  it("holds Files where the window leaves the full column beside it", () => {
    expect(filesFit(1236, size)).toBe(true);
    expect(filesFit(1280, size)).toBe(true);
  });

  it("doesn't where the column would narrow", () => {
    expect(filesFit(1235, size)).toBe(false);
    expect(filesFit(1200, size)).toBe(false);
  });

  it("measures against the column the window gets", () => {
    // 1400 px windows get the 1024 px column, which needs 1400 px beside Files
    expect(filesFit(1400, { ...size, column: 1024 })).toBe(true);
    expect(filesFit(1399, { ...size, column: 1024 })).toBe(false);
  });
});

describe("reading sizes off the stylesheet", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("style");
  });

  it("reads px custom properties, NaN when unset", () => {
    document.documentElement.style.setProperty("--test-size", "42px");
    expect(cssPx(document.documentElement, "--test-size")).toBe(42);
    expect(cssPx(document.documentElement, "--test-unset")).toBeNaN();
  });

  it("reads the outline's and Files' sizes", () => {
    const root = document.documentElement;
    root.style.setProperty("--skriv-outline-min-width", "150px");
    root.style.setProperty("--skriv-outline-width", "200px");
    root.style.setProperty("--skriv-outline-inset", "16px");
    root.style.setProperty("--skriv-outline-gap", "32px");
    root.style.setProperty("--skriv-files-width", "256px");
    root.style.setProperty("--skriv-editor-max-width", "860px");
    root.style.setProperty("--skriv-editor-padding-x", "60px");

    expect(outlineSize(root)).toEqual(OUTLINE);
    expect(filesSize()).toEqual({ files: 256, column: 860, paddingX: 60 });
  });
});
