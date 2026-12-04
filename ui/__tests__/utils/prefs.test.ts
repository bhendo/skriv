import { describe, it, expect, beforeEach, vi } from "vitest";
import { autoSavePref, boolPref, filesOpenPref, outlineOpenPref } from "../../utils/prefs";

describe("boolPref", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reads its fallback when nothing is stored", () => {
    expect(boolPref("test:on", true).load()).toBe(true);
    expect(boolPref("test:off", false).load()).toBe(false);
  });

  it("round-trips both values", () => {
    const pref = boolPref("test:pref", true);
    pref.store(false);
    expect(pref.load()).toBe(false);
    pref.store(true);
    expect(pref.load()).toBe(true);
  });

  it("reads an unknown stored value as its fallback", () => {
    localStorage.setItem("test:pref", "banana");
    expect(boolPref("test:pref", false).load()).toBe(false);
  });

  it("falls back when localStorage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(boolPref("test:pref", true).load()).toBe(true);
  });
});

describe("the app's prefs", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("start with auto-save on", () => {
    expect(autoSavePref.load()).toBe(true);
  });

  it("start with Files closed and the outline open (#162)", () => {
    expect(filesOpenPref.load()).toBe(false);
    expect(outlineOpenPref.load()).toBe(true);
  });
});
