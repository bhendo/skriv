import { describe, it, expect } from "vitest";
// Vite ?raw import: the Rust menu source as a string, so parity is checked
// against what is actually compiled, not a copy.
import menuRs from "../../../src-tauri/src/menu.rs?raw";
import {
  SHORTCUTS,
  displayChord,
  displayEditorChord,
  menuEventName,
  parseChord,
  shortcutBindings,
  type KeyBinding,
} from "../../utils/shortcuts";
import { canonicalKey, registryKeys } from "../../utils/editorKeymap";
import { MAC_UA, WINDOWS_UA, stubPlatform } from "../mocks/shortcuts";

// "/" is allowed only without Alt: parseChord derives Alt matchers as
// e.code "Key<letter>", which has no equivalent for punctuation.
const CHORD_GRAMMAR = /^CmdOrCtrl((\+Alt)?(\+Shift)?\+[A-Z]|(\+Shift)?\+\/)$/;
const NON_MAC_CHORD_GRAMMAR = /^Ctrl(\+Alt)?(\+Shift)?\+[A-Z]$/;

/** The single letter a binding targets, whether it uses key or code. */
function boundLetter(b: KeyBinding): string {
  if (b.code !== undefined) return b.code.replace(/^Key/, "").toLowerCase();
  return b.key ?? "";
}

describe("shortcut registry invariants", () => {
  it("ids are unique", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("chords follow the accelerator grammar", () => {
    for (const s of SHORTCUTS) {
      if (s.chord === undefined) {
        // Menu-only entry: no binding at all, so a nonMacChord would be dead.
        expect(s.nonMacChord, `nonMacChord of chordless ${s.id}`).toBeUndefined();
        continue;
      }
      expect(s.chord, `chord of ${s.id}`).toMatch(CHORD_GRAMMAR);
      if (s.nonMacChord !== undefined) {
        expect(s.nonMacChord, `nonMacChord of ${s.id}`).toMatch(NON_MAC_CHORD_GRAMMAR);
      }
    }
  });

  it("chordless entries derive no keydown bindings", () => {
    for (const s of SHORTCUTS.filter((s) => s.chord === undefined)) {
      expect(shortcutBindings(s), `bindings of ${s.id}`).toEqual([]);
    }
  });

  it("chordless entries have a menu item, the only way to run them", () => {
    for (const s of SHORTCUTS.filter((s) => s.chord === undefined)) {
      expect(s.menu, `menu of chordless ${s.id}`).toBeDefined();
    }
  });

  it("no two derived bindings can match the same keydown", () => {
    const all = SHORTCUTS.flatMap((s) => shortcutBindings(s).map((b) => ({ id: s.id, b })));
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const { id: idA, b: a } = all[i];
        const { id: idB, b } = all[j];
        const collide =
          boundLetter(a) === boundLetter(b) &&
          a.alt === b.alt &&
          a.shift === b.shift &&
          // mac scopes overlap unless explicitly disjoint
          (a.mac === undefined || b.mac === undefined || a.mac === b.mac);
        expect(collide, `${idA} and ${idB} bind the same chord`).toBe(false);
      }
    }
  });
});

describe("binding derivation", () => {
  it("parses a plain chord into a key matcher", () => {
    expect(parseChord("CmdOrCtrl+Shift+G")).toEqual({ key: "g", alt: false, shift: true });
  });

  it("parses an Alt chord into a code matcher (Alt rewrites e.key on mac hardware)", () => {
    expect(parseChord("CmdOrCtrl+Alt+P")).toEqual({ code: "KeyP", alt: true, shift: false });
  });

  it("derives the non-mac binding from nonMacChord, so tooltip and behavior cannot drift", () => {
    const replace = SHORTCUTS.find((s) => s.id === "replace");
    if (!replace) throw new Error("replace shortcut missing");
    expect(shortcutBindings(replace)).toEqual([
      { code: "KeyF", alt: true, shift: false },
      { key: "h", alt: false, shift: false, mac: false },
    ]);
  });
});

describe("displayChord", () => {
  it("renders mac symbols in ⌥⇧⌘ order", () => {
    stubPlatform(MAC_UA);
    expect(displayChord("find-next")).toBe("⌘G");
    expect(displayChord("find-prev")).toBe("⇧⌘G");
    expect(displayChord("save-as")).toBe("⇧⌘S");
    expect(displayChord("replace")).toBe("⌥⌘F");
    expect(displayChord("toggle-source-mode")).toBe("⌘/");
  });

  it("renders Ctrl chords elsewhere", () => {
    stubPlatform(WINDOWS_UA);
    expect(displayChord("find-next")).toBe("Ctrl+G");
    expect(displayChord("find-prev")).toBe("Ctrl+Shift+G");
    expect(displayChord("save-as")).toBe("Ctrl+Shift+S");
    expect(displayChord("toggle-source-mode")).toBe("Ctrl+/");
  });

  it("uses the non-mac chord override where the convention differs", () => {
    stubPlatform(WINDOWS_UA);
    expect(displayChord("replace")).toBe("Ctrl+H");
  });
});

describe("displayEditorChord", () => {
  it("renders CodeMirror keys as mac symbols", () => {
    stubPlatform(MAC_UA);
    expect(displayEditorChord("Mod-b")).toBe("⌘B");
    expect(displayEditorChord("Mod-`")).toBe("⌘`");
    expect(displayEditorChord("Mod-Alt-x")).toBe("⌥⌘X");
    expect(displayEditorChord("Mod-Shift-x")).toBe("⇧⌘X");
  });

  it("renders CodeMirror keys as Ctrl chords elsewhere", () => {
    stubPlatform(WINDOWS_UA);
    expect(displayEditorChord("Mod-b")).toBe("Ctrl+B");
    expect(displayEditorChord("Mod-Alt-x")).toBe("Ctrl+Alt+X");
    expect(displayEditorChord("Mod-Shift-x")).toBe("Ctrl+Shift+X");
  });
});

describe("menu.rs parity", () => {
  // let <var> = accel(MenuItemBuilder::with_id("id", "Label"), "Chord") —
  // rustfmt may split this across lines, so whitespace is flexible everywhere.
  const ACCEL_ITEM =
    /let\s+(\w+)\s*=\s*accel\(\s*MenuItemBuilder::with_id\(\s*"([^"]+)",\s*"([^"]+)",?\s*\)\s*,\s*"([^"]+)"\s*,?\s*\)/g;
  // let <var> = (Check)MenuItemBuilder::with_id("id", "Label"), built
  // directly rather than through accel(): an item without an accelerator,
  // for a menu-only (chordless) registry entry.
  const KEYLESS_ITEM =
    /let\s+(\w+)\s*=\s*(?:Check)?MenuItemBuilder::with_id\(\s*"([^"]+)",\s*"([^"]+)",?\s*\)/g;
  const EMIT = /"([\w-]+)"\s*=>\s*emit_to_focused\(\s*app,\s*"([\w-]+)",?\s*\)/g;
  // Every match arm id in on_menu_event (the file's only match statement).
  const MATCH_ARM = /"([\w-]+)"\s*=>/g;

  const menuItems = new Map<string, { varName: string; label: string; accelerator: string }>();
  for (const m of menuRs.matchAll(ACCEL_ITEM)) {
    menuItems.set(m[2], { varName: m[1], label: m[3], accelerator: m[4] });
  }
  const keylessItems = new Map<string, { varName: string; label: string }>();
  for (const m of menuRs.matchAll(KEYLESS_ITEM)) {
    keylessItems.set(m[2], { varName: m[1], label: m[3] });
  }
  const menuEmits = new Map<string, string>();
  for (const m of menuRs.matchAll(EMIT)) {
    menuEmits.set(m[1], m[2]);
  }
  const matchArmIds = new Set([...menuRs.matchAll(MATCH_ARM)].map((m) => m[1]));
  // .minimize(), .separator(), .about(None): the predefined items, one call
  // per line of a builder chain.
  const PREDEFINED_CALL = /^\s*\.(\w+)\((?:None)?\)\s*$/gm;
  const predefinedCalls = [...menuRs.matchAll(PREDEFINED_CALL)].map((m) => m[1]);

  const menuShortcuts = SHORTCUTS.filter((s) => s.menu !== undefined);
  const eventShortcuts = SHORTCUTS.filter((s) => s.menu === "event");

  it("extracts menu items, emit mappings, and match arms (regex canary)", () => {
    // If menu.rs is restructured such that the patterns stop matching, fail
    // loudly here instead of vacuously passing the diffs below.
    expect(menuItems.size).toBeGreaterThan(0);
    expect(keylessItems.size).toBeGreaterThan(0);
    expect(menuEmits.size).toBeGreaterThan(0);
    expect(matchArmIds.size).toBeGreaterThan(0);
    expect(predefinedCalls.length).toBeGreaterThan(0);
  });

  it("every registry menu shortcut has a menu.rs item with the same label and accelerator", () => {
    for (const s of menuShortcuts) {
      if (s.chord === undefined) {
        // Chordless registry entries are menu-only: same label, no
        // accelerator anywhere.
        const item = keylessItems.get(s.id);
        if (!item) throw new Error(`menu.rs has no unaccelerated item "${s.id}"`);
        expect(item.label, `label of ${s.id}`).toBe(s.label);
        expect(menuItems.has(s.id), `${s.id} is chordless but accelerated in menu.rs`).toBe(false);
        continue;
      }
      const item = menuItems.get(s.id);
      if (!item) throw new Error(`menu.rs has no accelerated item "${s.id}"`);
      expect(item.label, `label of ${s.id}`).toBe(s.label);
      expect(item.accelerator, `accelerator of ${s.id}`).toBe(s.chord);
    }
  });

  it("every menu.rs item is attached to a submenu", () => {
    // Constructing an item without .item(&x) compiles and passes the other
    // checks, but the menu entry silently never appears.
    for (const [id, item] of [...menuItems, ...keylessItems]) {
      expect(
        menuRs.includes(`.item(&${item.varName})`),
        `"${id}" is built but never attached`
      ).toBe(true);
    }
  });

  it("every menu.rs item is handled in on_menu_event", () => {
    // A forgotten arm falls into the catch-all: menu entry present, click
    // does nothing.
    for (const s of menuShortcuts) {
      expect(matchArmIds.has(s.id), `no on_menu_event arm for "${s.id}"`).toBe(true);
    }
  });

  it("every menu.rs item is in the registry", () => {
    const ids = new Set<string>(menuShortcuts.map((s) => s.id));
    for (const id of [...menuItems.keys(), ...keylessItems.keys()]) {
      expect(ids.has(id), `menu.rs item "${id}" is not in the shortcut registry`).toBe(true);
    }
  });

  it("no registry chord takes the mac key of a predefined menu item", () => {
    // The webview sees a key before the menu does, so a registry chord on
    // one of these silently takes it from the item: ⌘M ran source mode
    // instead of Minimize (#157). Keys from muda's
    // PredefinedMenuItemType::accelerator; a new predefined item in menu.rs
    // fails here until its key is listed.
    const PREDEFINED_KEYS: Record<string, readonly string[]> = {
      about: [],
      services: [],
      show_all: [],
      separator: [],
      hide: ["Mod-h"],
      hide_others: ["Alt-Mod-h"],
      close_window: ["Mod-w"],
      undo: ["Mod-z"],
      redo: ["Shift-Mod-z"],
      cut: ["Mod-x"],
      copy: ["Mod-c"],
      paste: ["Mod-v"],
      select_all: ["Mod-a"],
      minimize: ["Mod-m"],
      fullscreen: ["Ctrl-Mod-f"],
    };
    // set_as_help_menu_for_nsapp gives the Help menu macOS's search field, on ⌘?
    const HELP_SEARCH = "Shift-Mod-/";

    const keys = predefinedCalls.flatMap((call) => {
      const callKeys: readonly string[] | undefined = PREDEFINED_KEYS[call];
      if (!callKeys) throw new Error(`no PREDEFINED_KEYS entry for menu.rs .${call}()`);
      return callKeys;
    });
    const reserved = registryKeys("mac");
    for (const key of [...keys, HELP_SEARCH]) {
      expect(reserved.has(canonicalKey(key, "mac")), `a registry chord takes ${key}`).toBe(false);
    }
  });

  it("menu.rs emits exactly what useMenuEvents listens for, in both directions", () => {
    for (const s of eventShortcuts) {
      expect(menuEmits.get(s.id), `emit for ${s.id}`).toBe(menuEventName(s.id));
    }
    const known = new Set<string>(eventShortcuts.map((s) => s.id));
    for (const id of menuEmits.keys()) {
      expect(known.has(id), `menu.rs emits for "${id}", unknown to the registry`).toBe(true);
    }
  });

  it("native menu shortcuts emit no event", () => {
    for (const s of menuShortcuts.filter((s) => s.menu === "native")) {
      expect(menuEmits.has(s.id), `${s.id} should be handled in Rust, not emitted`).toBe(false);
    }
  });
});
