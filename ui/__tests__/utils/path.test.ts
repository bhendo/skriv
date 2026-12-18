// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  fileNameFromPath,
  parentDirFromPath,
  parentFolderName,
  abbreviateHome,
  isS3Uri,
  windowTitle,
  withS3Scheme,
} from "../../utils/path";

describe("withS3Scheme", () => {
  it("adds the scheme only when it is missing", () => {
    expect(withS3Scheme(" bucket/a.md ")).toBe("s3://bucket/a.md");
    expect(withS3Scheme("s3://bucket/a.md")).toBe("s3://bucket/a.md");
  });
});

describe("isS3Uri", () => {
  it("recognizes s3:// locations only", () => {
    expect(isS3Uri("s3://bucket/notes/a.md")).toBe(true);
    expect(isS3Uri("/Users/b/s3://a.md")).toBe(false);
    expect(isS3Uri("/Users/b/a.md")).toBe(false);
    expect(isS3Uri(null)).toBe(false);
  });
});

// #180: S3 locations go through the same helpers as local paths.
describe("S3 locations", () => {
  it("name the object and its folder", () => {
    expect(fileNameFromPath("s3://bucket/notes/a.md")).toBe("a.md");
    expect(parentFolderName("s3://bucket/notes/a.md")).toBe("notes");
    expect(parentFolderName("s3://bucket/a.md")).toBe("bucket");
    expect(parentDirFromPath("s3://bucket/notes/a.md")).toBe("s3://bucket/notes");
  });

  it("title by their folder", () => {
    expect(windowTitle("s3://bucket/notes/a.md", "/Users/b", false, true)).toBe(
      "a.md — s3://bucket/notes — Read Only"
    );
  });
});

describe("fileNameFromPath", () => {
  it("returns the final segment", () => {
    expect(fileNameFromPath("/Users/b/notes/ideas.md")).toBe("ideas.md");
    expect(fileNameFromPath("C:\\docs\\ideas.md")).toBe("ideas.md");
  });

  it("falls back to Untitled", () => {
    expect(fileNameFromPath(null)).toBe("Untitled");
    expect(fileNameFromPath("")).toBe("Untitled");
  });
});

describe("parentDirFromPath", () => {
  it("returns everything before the last separator", () => {
    expect(parentDirFromPath("/Users/b/notes/ideas.md")).toBe("/Users/b/notes");
    expect(parentDirFromPath("C:\\docs\\ideas.md")).toBe("C:\\docs");
  });

  it("returns empty for bare names and root-level files", () => {
    expect(parentDirFromPath("ideas.md")).toBe("");
    expect(parentDirFromPath("/ideas.md")).toBe("");
  });
});

describe("abbreviateHome", () => {
  it("replaces the home prefix with ~", () => {
    expect(abbreviateHome("/Users/b/docs", "/Users/b")).toBe("~/docs");
    expect(abbreviateHome("/Users/b", "/Users/b")).toBe("~");
  });

  it("tolerates a trailing separator on home", () => {
    expect(abbreviateHome("/Users/b/docs", "/Users/b/")).toBe("~/docs");
  });

  it("only abbreviates at a path-segment boundary", () => {
    expect(abbreviateHome("/Users/bob/docs", "/Users/b")).toBe("/Users/bob/docs");
  });

  it("passes through when home is unknown", () => {
    expect(abbreviateHome("/Users/b/docs", null)).toBe("/Users/b/docs");
  });
});

describe("windowTitle", () => {
  it("shows name and abbreviated directory", () => {
    expect(windowTitle("/Users/b/docs/ideas.md", "/Users/b", false)).toBe("ideas.md — ~/docs");
  });

  it("appends the Edited marker", () => {
    expect(windowTitle("/Users/b/docs/ideas.md", "/Users/b", true)).toBe(
      "ideas.md — ~/docs — Edited"
    );
  });

  it("shows the full directory when home is unknown", () => {
    expect(windowTitle("/Users/b/docs/ideas.md", null, false)).toBe("ideas.md — /Users/b/docs");
  });

  it("shows Untitled with no directory when no file is open", () => {
    expect(windowTitle(null, "/Users/b", false)).toBe("Untitled");
    expect(windowTitle(null, "/Users/b", true)).toBe("Untitled — Edited");
  });

  it("marks a read-only document, which is never Edited", () => {
    expect(windowTitle("/Users/b/docs/ideas.md", "/Users/b", true, true)).toBe(
      "ideas.md — ~/docs — Read Only"
    );
  });
});
