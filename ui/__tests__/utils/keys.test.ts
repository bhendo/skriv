import { describe, it, expect } from "vitest";
import { canonicalKey, displayKey, eventKey } from "../../utils/keys";

describe("canonicalKey", () => {
  it("resolves Mod per platform", () => {
    expect(canonicalKey("Mod-b", "mac")).toBe("Meta-b");
    expect(canonicalKey("Mod-b", "win")).toBe("Ctrl-b");
    expect(canonicalKey("Mod-b", "linux")).toBe("Ctrl-b");
  });

  it("puts modifiers in one order, whatever order a keymap wrote them in", () => {
    expect(canonicalKey("Shift-Mod-k", "mac")).toBe(canonicalKey("Mod-Shift-k", "mac"));
    expect(canonicalKey("Shift-Alt-m", "mac")).toBe("Alt-Shift-m");
    expect(canonicalKey("Cmd-Ctrl-s", "mac")).toBe("Ctrl-Meta-s");
  });

  it("folds modifier aliases and letter case", () => {
    expect(canonicalKey("Cmd-Alt-[", "mac")).toBe("Alt-Meta-[");
    expect(canonicalKey("Control-G", "win")).toBe("Ctrl-g");
  });

  it("keeps a trailing - as the key", () => {
    expect(canonicalKey("Mod--", "mac")).toBe("Meta--");
  });
});

describe("displayKey", () => {
  it("renders mac symbols in ⌃⌥⇧⌘ order", () => {
    expect(displayKey("Alt-Ctrl-Meta-Shift-s", "mac")).toBe("⌃⌥⇧⌘S");
    expect(displayKey("Meta-/", "mac")).toBe("⌘/");
  });

  it("renders Ctrl+Alt+Shift text elsewhere", () => {
    expect(displayKey("Alt-Ctrl-Shift-s", "win")).toBe("Ctrl+Alt+Shift+S");
  });

  it("keeps a trailing - as the key", () => {
    expect(displayKey("Meta--", "mac")).toBe("⌘-");
  });
});

describe("eventKey", () => {
  const key = (init: KeyboardEventInit) => eventKey(new KeyboardEvent("keydown", init));

  it("spells a keydown the way canonicalKey spells the chord", () => {
    expect(key({ key: "s", metaKey: true })).toBe(canonicalKey("Mod-s", "mac"));
    expect(key({ key: "s", ctrlKey: true, metaKey: true })).toBe(canonicalKey("Ctrl-Cmd-s", "mac"));
    expect(key({ key: "/", ctrlKey: true })).toBe(canonicalKey("Mod-/", "win"));
  });

  it("names every modifier the event holds", () => {
    expect(key({ key: "n", ctrlKey: true })).toBe("Ctrl-n");
    expect(key({ key: "s", metaKey: true, shiftKey: true, altKey: true, code: "KeyS" })).toBe(
      "Alt-Meta-Shift-s"
    );
  });

  it("lowercases the letter Shift capitalizes", () => {
    expect(key({ key: "G", metaKey: true, shiftKey: true })).toBe("Meta-Shift-g");
  });

  it("takes the letter from code when Alt rewrites the key", () => {
    // mac hardware: Alt+F types "ƒ"
    expect(key({ key: "ƒ", metaKey: true, altKey: true, code: "KeyF" })).toBe("Alt-Meta-f");
  });

  it("keeps the key itself under Alt when it is no letter", () => {
    expect(key({ key: "÷", metaKey: true, altKey: true, code: "Slash" })).toBe("Alt-Meta-÷");
  });
});
