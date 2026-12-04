// @vitest-environment node
import { describe, it, expect } from "vitest";
import { defaultKeymap } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import {
  appDefaultKeymap,
  canonicalKey,
  claimedKeys,
  registryKeys,
  withoutRegistryChords,
} from "../../utils/editorKeymap";

const noop = () => false;

describe("canonicalKey", () => {
  it("resolves Mod per platform", () => {
    expect(canonicalKey("Mod-b", "mac")).toBe("Meta-b");
    expect(canonicalKey("Mod-b", "win")).toBe("Ctrl-b");
    expect(canonicalKey("Mod-b", "linux")).toBe("Ctrl-b");
  });

  it("puts modifiers in one order, whatever order a keymap wrote them in", () => {
    expect(canonicalKey("Shift-Mod-k", "mac")).toBe(canonicalKey("Mod-Shift-k", "mac"));
    expect(canonicalKey("Shift-Alt-m", "mac")).toBe("Alt-Shift-m");
  });

  it("folds modifier aliases and letter case", () => {
    expect(canonicalKey("Cmd-Alt-[", "mac")).toBe("Alt-Meta-[");
    expect(canonicalKey("Control-G", "win")).toBe("Ctrl-g");
  });

  it("keeps a trailing - as the key", () => {
    expect(canonicalKey("Mod--", "mac")).toBe("Meta--");
  });
});

describe("registryKeys", () => {
  it("holds each registry chord in canonical form", () => {
    expect(registryKeys("mac").has("Meta-Shift-s")).toBe(true);
    expect(registryKeys("win").has("Ctrl-Shift-s")).toBe(true);
  });

  it("adds nonMacChord off mac only", () => {
    expect(registryKeys("win").has("Ctrl-h")).toBe(true);
    expect(registryKeys("mac").has("Ctrl-h")).toBe(false);
  });
});

describe("claimedKeys", () => {
  it("takes the platform's own key over the default", () => {
    const b: KeyBinding = { key: "Ctrl-m", mac: "Shift-Alt-m", run: noop };
    expect(claimedKeys(b, "mac")).toEqual(["Alt-Shift-m"]);
    expect(claimedKeys(b, "linux")).toEqual(["Ctrl-m"]);
  });

  it("includes the Shift chord a shift command runs on", () => {
    const b: KeyBinding = { key: "Mod-g", run: noop, shift: noop };
    expect(claimedKeys(b, "mac")).toEqual(["Meta-g", "Meta-Shift-g"]);
  });

  it("claims nothing on a platform the binding has no key for", () => {
    expect(claimedKeys({ mac: "Ctrl-b", run: noop }, "win")).toEqual([]);
  });
});

describe("withoutRegistryChords", () => {
  it("keeps a key on the platforms where it collides with no registry chord", () => {
    // Ctrl+H is Find and Replace off mac only (nonMacChord)
    const b: KeyBinding = { key: "Ctrl-h", run: noop };
    expect(withoutRegistryChords([b])).toEqual([
      { run: noop, key: undefined, mac: "Ctrl-h", win: undefined, linux: undefined },
    ]);
  });

  it("drops a binding that collides on every platform", () => {
    expect(withoutRegistryChords([{ key: "Mod-s", run: noop }])).toEqual([]);
  });
});

describe("appDefaultKeymap", () => {
  it("drops toggleComment's Mod-/, the source-mode chord", () => {
    expect(defaultKeymap.some((b) => b.key === "Mod-/")).toBe(true);
    expect(appDefaultKeymap.some((b) => b.key === "Mod-/")).toBe(false);
  });

  it("keeps toggleTabFocusMode on every platform: Ctrl+M is no app chord since #157", () => {
    const tabFocus = appDefaultKeymap.find((b) => b.mac === "Shift-Alt-m");
    if (!tabFocus) throw new Error("toggleTabFocusMode binding missing");
    expect(claimedKeys(tabFocus, "mac")).toEqual(["Alt-Shift-m"]);
    expect(claimedKeys(tabFocus, "win")).toEqual(["Ctrl-m"]);
    expect(claimedKeys(tabFocus, "linux")).toEqual(["Ctrl-m"]);
  });

  it("keeps every other default binding", () => {
    // Canary: if this fails after a registry or CodeMirror change, another
    // default binding started colliding with a registry chord on every
    // platform. Make sure losing it in the editor is intended.
    expect(appDefaultKeymap).toHaveLength(defaultKeymap.length - 1);
  });
});
