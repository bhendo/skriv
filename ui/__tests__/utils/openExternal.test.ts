import { describe, it, expect, vi, afterEach } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";
import { openExternalUrl } from "../../utils/openExternal";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

afterEach(() => {
  vi.mocked(openUrl).mockClear();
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
