import { describe, it, expect } from "vitest";
// Vite ?raw import: the Rust menu source as a string, so parity is checked
// against what is actually compiled, not a copy.
import menuRs from "../../../src-tauri/src/menu.rs?raw";
import {
  SHORTCUTS,
  chordKey,
  displayChord,
  displayEditorChord,
  menuEventName,
  platformChords,
  registryKeys,
  shortcutById,
} from "../../utils/shortcuts";
import { canonicalKey } from "../../utils/keys";
import { KEY_PLATFORMS } from "../../utils/platform";
import { MAC_UA, WINDOWS_UA, stubPlatform } from "../mocks/shortcuts";

// The primary modifier, or Ctrl+Cmd for a mac key (⌃⌘S). Alt goes with
// letters only: under Alt a keydown's letter comes from e.code, which spells
// punctuation otherwise ("Slash"). "/" takes no Shift: Shift turns its e.key
// into "?", so the chord could never match.
const CHORD_GRAMMAR = /^(CmdOrCtrl|Ctrl\+Cmd)((\+Alt)?(\+Shift)?\+[A-Z]|\+\/)$/;
const NON_MAC_CHORD_GRAMMAR = /^Ctrl(\+Alt)?(\+Shift)?\+[A-Z]$/;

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

  it("every chord has a key off mac", () => {
    // A mac key (Ctrl+Cmd+…) binds on mac only, so it needs a nonMacChord.
    for (const s of SHORTCUTS.filter((s) => s.chord !== undefined)) {
      expect(platformChords(s, "win"), `chords of ${s.id} off mac`).not.toEqual([]);
    }
  });

  it("chordless entries bind no key", () => {
    for (const s of SHORTCUTS.filter((s) => s.chord === undefined)) {
      for (const platform of KEY_PLATFORMS) {
        expect(platformChords(s, platform), `chords of ${s.id}`).toEqual([]);
      }
    }
  });

  it("chordless entries have a menu item, the only way to run them", () => {
    for (const s of SHORTCUTS.filter((s) => s.chord === undefined)) {
      expect(s.menu, `menu of chordless ${s.id}`).toBeDefined();
    }
  });

  it.each(KEY_PLATFORMS)("no two chords take the same key on %s", (platform) => {
    // registryKeys would keep only the last shortcut on a shared key
    const owners = new Map<string, string[]>();
    for (const s of SHORTCUTS) {
      for (const chord of platformChords(s, platform)) {
        const key = chordKey(chord, platform);
        owners.set(key, [...(owners.get(key) ?? []), s.id]);
      }
    }
    expect([...owners.values()].filter((ids) => ids.length > 1)).toEqual([]);
  });
});

describe("platformChords", () => {
  it("binds a CmdOrCtrl chord everywhere", () => {
    expect(platformChords(shortcutById("save"), "mac")).toEqual(["CmdOrCtrl+S"]);
    expect(platformChords(shortcutById("save"), "linux")).toEqual(["CmdOrCtrl+S"]);
  });

  it("adds nonMacChord off mac", () => {
    const replace = shortcutById("replace");
    expect(platformChords(replace, "mac")).toEqual(["CmdOrCtrl+Alt+F"]);
    expect(platformChords(replace, "win")).toEqual(["CmdOrCtrl+Alt+F", "Ctrl+H"]);
  });

  it("binds a mac key on mac only, with nonMacChord in its place elsewhere", () => {
    const files = shortcutById("toggle-files");
    expect(platformChords(files, "mac")).toEqual(["Ctrl+Cmd+S"]);
    expect(platformChords(files, "win")).toEqual(["Ctrl+Shift+E"]);
  });
});

describe("registryKeys", () => {
  it("maps each chord in canonical form to its shortcut", () => {
    expect(registryKeys("mac").get("Meta-Shift-s")).toBe("save-as");
    expect(registryKeys("win").get("Ctrl-Shift-s")).toBe("save-as");
  });

  it("holds an Alt chord by its letter", () => {
    expect(registryKeys("mac").get("Alt-Meta-f")).toBe("replace");
  });

  it("adds nonMacChord off mac only", () => {
    expect(registryKeys("win").get("Ctrl-h")).toBe("replace");
    expect(registryKeys("mac").has("Ctrl-h")).toBe(false);
  });

  it("holds ⌃⌘S for Files on mac and Ctrl+Shift+E elsewhere (#156)", () => {
    expect(registryKeys("mac").get("Ctrl-Meta-s")).toBe("toggle-files");
    expect(registryKeys("linux").get("Ctrl-Shift-e")).toBe("toggle-files");
    expect(registryKeys("linux").has("Ctrl-Meta-s")).toBe(false);
  });

  it("leaves ⌘B to the editor's bold (#156)", () => {
    expect(registryKeys("mac").has("Meta-b")).toBe(false);
    expect(registryKeys("win").has("Ctrl-b")).toBe(false);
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

  it("puts ⌃ first in a mac key", () => {
    stubPlatform(MAC_UA);
    expect(displayChord("toggle-files")).toBe("⌃⌘S");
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
    expect(displayChord("toggle-files")).toBe("Ctrl+Shift+E");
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
