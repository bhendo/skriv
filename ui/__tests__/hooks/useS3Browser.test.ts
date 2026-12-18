// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  S3_ROOT,
  isMarkdownLocation,
  normalizeS3Location,
  parentS3Location,
} from "../../hooks/useS3Browser";

describe("normalizeS3Location", () => {
  it("adds the scheme and the trailing slash", () => {
    expect(normalizeS3Location("bucket/notes")).toBe("s3://bucket/notes/");
    expect(normalizeS3Location("  s3://bucket ")).toBe("s3://bucket/");
    expect(normalizeS3Location("s3://bucket/notes/")).toBe("s3://bucket/notes/");
  });

  it("reads nothing, or the bare scheme, as the bucket list", () => {
    expect(normalizeS3Location("")).toBe(S3_ROOT);
    expect(normalizeS3Location("s3://")).toBe(S3_ROOT);
  });
});

describe("parentS3Location", () => {
  it("drops the last folder", () => {
    expect(parentS3Location("s3://bucket/a/b/")).toBe("s3://bucket/a/");
    expect(parentS3Location("s3://bucket/a/")).toBe("s3://bucket/");
  });

  it("goes from a bucket's root to the bucket list", () => {
    expect(parentS3Location("s3://bucket/")).toBe(S3_ROOT);
  });
});

describe("isMarkdownLocation", () => {
  it("matches the extensions the backend opens", () => {
    expect(isMarkdownLocation("s3://bucket/a.md")).toBe(true);
    expect(isMarkdownLocation("bucket/a.markdown ")).toBe(true);
    expect(isMarkdownLocation("s3://bucket/a.MD")).toBe(false);
    expect(isMarkdownLocation("s3://bucket/md/")).toBe(false);
  });
});
