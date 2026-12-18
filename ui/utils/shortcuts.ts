import { canonicalKey, displayKey, eventKey } from "./keys";
import { keyPlatform, type KeyPlatform } from "./platform";

/**
 * Single source of truth for keyboard shortcuts (#78). Each entry defines a
 * chord once, in Tauri accelerator syntax: registryKeys turns the chords into
 * one key table per platform, which useKeyboardShortcuts matches keydown
 * events against and the editor keymaps are checked against
 * (editorKeymap.ts); useMenuEvents listens for the menu events derived from
 * `menu`, tooltips render via `displayChord`, and a parity test diffs
 * `id`/`label`/`chord` against the accelerator strings in
 * src-tauri/src/menu.rs.
 *
 * A keydown runs a shortcut only when it holds exactly the chord's modifiers,
 * since the table is keyed by every modifier a key holds (#156).
 */

export type ShortcutGroup = "File" | "Search" | "View" | "Help";

interface ShortcutDef {
  id: string;
  /** Cheatsheet section. */
  group: ShortcutGroup;
  /** For menu shortcuts, must match the menu.rs item label exactly (parity-tested). */
  label: string;
  /**
   * Tauri accelerator syntax; for menu shortcuts, menu.rs must use this exact
   * string (parity-tested). A chord that names Cmd (Ctrl+Cmd+S) is a mac key
   * and binds there only, so it needs a `nonMacChord`. Absent for menu-only
   * entries: no keyboard binding, no accelerator in menu.rs, and the
   * cheatsheet skips them.
   */
  chord?: string;
  /**
   * The non-mac chord where the convention differs (Ctrl+H for replace):
   * shown there, and bound there alongside `chord` unless that is a mac key.
   */
  nonMacChord?: string;
  /** "event": the menu.rs item emits `menu-${id}`; "native": handled in Rust. Absent: no menu item. */
  menu?: "event" | "native";
}

const REGISTRY = [
  {
    id: "new-window",
    group: "File",
    label: "New Window",
    chord: "CmdOrCtrl+N",
    menu: "native",
  },
  {
    id: "open",
    group: "File",
    label: "Open…",
    chord: "CmdOrCtrl+O",
    menu: "event",
  },
  {
    // In-app browser for markdown in S3 (#180); the system dialog can't reach it.
    id: "open-s3",
    group: "File",
    label: "Open from S3…",
    chord: "CmdOrCtrl+Shift+O",
    menu: "event",
  },
  {
    id: "save",
    group: "File",
    label: "Save",
    chord: "CmdOrCtrl+S",
    menu: "event",
  },
  {
    id: "save-as",
    group: "File",
    label: "Save As…",
    chord: "CmdOrCtrl+Shift+S",
    menu: "event",
  },
  {
    // Menu-only checkbox (#2): auto-save has no chord anywhere (Typora,
    // VS Code); the on/off state lives in the File menu.
    id: "toggle-auto-save",
    group: "File",
    label: "Auto Save",
    menu: "event",
  },
  {
    // Native: Rust asks every window to close (save or prompt) before
    // exiting. The webview claims the chord first on macOS, so its handler
    // goes through the same path (#138).
    id: "quit",
    group: "File",
    label: "Quit Skriv",
    chord: "CmdOrCtrl+Q",
    menu: "native",
  },
  {
    id: "find",
    group: "Search",
    label: "Find…",
    chord: "CmdOrCtrl+F",
    menu: "event",
  },
  {
    // Cmd+Alt+F is the macOS convention for replace (Cmd+H belongs to Hide);
    // Ctrl+H is the convention everywhere else.
    id: "replace",
    group: "Search",
    label: "Find and Replace…",
    chord: "CmdOrCtrl+Alt+F",
    nonMacChord: "Ctrl+H",
    menu: "event",
  },
  {
    id: "find-next",
    group: "Search",
    label: "Find Next",
    chord: "CmdOrCtrl+G",
  },
  {
    id: "find-prev",
    group: "Search",
    label: "Find Previous",
    chord: "CmdOrCtrl+Shift+G",
  },
  {
    // ⌘/ is Typora's key for its source code mode. Not ⌘M: that is Window ▸
    // Minimize in every Mac app, and the webview claimed it before the menu
    // (#157).
    id: "toggle-source-mode",
    group: "View",
    label: "Toggle Source Mode",
    chord: "CmdOrCtrl+/",
    menu: "event",
  },
  {
    // ⌃⌘S is macOS's Show Sidebar key (Finder, Mail, Notes); ⌘B, the key
    // before #156, is bold in the editor (#155). Elsewhere Ctrl+B is bold
    // too, so Ctrl+Shift+E: VS Code's Explorer key, unbound in the editor.
    id: "toggle-files",
    group: "View",
    label: "Toggle Files",
    chord: "Ctrl+Cmd+S",
    nonMacChord: "Ctrl+Shift+E",
    menu: "event",
  },
  {
    id: "toggle-outline",
    group: "View",
    label: "Toggle Outline",
    chord: "CmdOrCtrl+Shift+L",
    menu: "event",
  },
  {
    // Menu-only (#157): its old key went to source mode. Help ▸ Keyboard
    // Shortcuts opens it, and ⌘? (the Help menu search) finds it by name.
    id: "keyboard-shortcuts",
    group: "Help",
    label: "Keyboard Shortcuts",
    menu: "event",
  },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof REGISTRY)[number]["id"];

/** Registry entry with its id narrowed to the known union. */
export type Shortcut = ShortcutDef & { id: ShortcutId };

/** The registry, widened so optional fields are accessible on every entry. */
export const SHORTCUTS: readonly Shortcut[] = REGISTRY;

/** One handler per shortcut; App passes the same map to both hooks. */
export type ShortcutHandlers = Record<ShortcutId, () => void>;

/** Shortcuts whose menu item emits an event for the frontend to handle. */
export const MENU_EVENT_SHORTCUTS = SHORTCUTS.filter((s) => s.menu === "event");

export function menuEventName(id: ShortcutId): string {
  return `menu-${id}`;
}

export function shortcutById(id: ShortcutId): Shortcut {
  const shortcut = SHORTCUTS.find((s) => s.id === id);
  if (!shortcut) throw new Error(`Unknown shortcut: ${id}`);
  return shortcut;
}

/** Whether an accelerator chord names Cmd, which makes it a mac key. */
function isMacChord(chord: string): boolean {
  return chord.split("+").includes("Cmd");
}

/**
 * The chords a shortcut binds on one platform: `chord` on mac; elsewhere
 * `chord` unless it is a mac key, then `nonMacChord`.
 */
export function platformChords(shortcut: Shortcut, platform: KeyPlatform): string[] {
  const { chord, nonMacChord } = shortcut;
  if (chord === undefined) return [];
  if (platform === "mac") return [chord];
  const chords = isMacChord(chord) ? [] : [chord];
  if (nonMacChord !== undefined) chords.push(nonMacChord);
  return chords;
}

/** An accelerator chord in canonicalKey's spelling: "CmdOrCtrl+Shift+S" → "Meta-Shift-s" on mac. */
export function chordKey(chord: string, platform: KeyPlatform): string {
  // Accelerator to CodeMirror syntax: "CmdOrCtrl+Shift+S" → "Mod-Shift-S"
  return canonicalKey(chord.replace("CmdOrCtrl", "Mod").split("+").join("-"), platform);
}

function keyTable(platform: KeyPlatform): ReadonlyMap<string, ShortcutId> {
  return new Map(
    SHORTCUTS.flatMap((s) =>
      platformChords(s, platform).map((chord) => [chordKey(chord, platform), s.id] as const)
    )
  );
}

const KEY_TABLES: Record<KeyPlatform, ReadonlyMap<string, ShortcutId>> = {
  mac: keyTable("mac"),
  win: keyTable("win"),
  linux: keyTable("linux"),
};

/**
 * Every chord the registry binds on one platform, canonical, with the
 * shortcut it runs. The keydown matcher and the editor's reserved keys
 * (editorKeymap.ts) both read this one table, so they cannot disagree.
 */
export function registryKeys(platform: KeyPlatform): ReadonlyMap<string, ShortcutId> {
  return KEY_TABLES[platform];
}

/**
 * The shortcut a keydown event invokes, or null. The event must hold exactly
 * the chord's modifiers: on mac, Ctrl+letter is text navigation (Ctrl+N is
 * next line, Ctrl+F forward a character; CodeMirror binds them) and ⌃⌘F is
 * Window ▸ Enter Full Screen, so ⌘N and ⌘F must not match them (#155).
 */
export function matchShortcut(e: KeyboardEvent): ShortcutId | null {
  return KEY_TABLES[keyPlatform()].get(eventKey(e)) ?? null;
}

/**
 * Chord for tooltips: mac symbols, Ctrl+Shift+X text elsewhere. Shows the
 * platform's own chord, nonMacChord where there is one, which platformChords
 * lists last.
 */
export function displayChord(id: ShortcutId): string {
  const platform = keyPlatform();
  const chords = platformChords(shortcutById(id), platform);
  if (chords.length === 0) throw new Error(`No chord to display for shortcut: ${id}`);
  return displayKey(chordKey(chords[chords.length - 1], platform), platform);
}

/**
 * Display form of a CodeMirror keymap key ("Mod-Alt-x"), for shortcuts that
 * live in the editor keymap rather than the registry.
 */
export function displayEditorChord(key: string): string {
  const platform = keyPlatform();
  return displayKey(canonicalKey(key, platform), platform);
}
