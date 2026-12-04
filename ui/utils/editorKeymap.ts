import { defaultKeymap } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import { SHORTCUTS, shortcutChords } from "./shortcuts";

/** The platforms CodeMirror resolves a binding's key for (its `mac`, `win` and `linux` fields). */
export type KeyPlatform = "mac" | "win" | "linux";
export const KEY_PLATFORMS: readonly KeyPlatform[] = ["mac", "win", "linux"];

/**
 * A CodeMirror key name in one spelling per platform, for comparing keys:
 * Mod resolved (Cmd on mac, Ctrl elsewhere) and modifier aliases folded as
 * CodeMirror's own (unexported) normalizeKeyName does, modifiers in
 * Alt-Ctrl-Meta-Shift order, letters lowercased. So "Shift-Mod-K",
 * "Mod-Shift-k" and, on mac, "Cmd-Shift-k" all compare equal.
 */
export function canonicalKey(name: string, platform: KeyPlatform): string {
  // A trailing "-" is the minus key, not a separator (CodeMirror's own split)
  const parts = name.split(/-(?!$)/);
  let key = parts[parts.length - 1];
  if (key.length === 1) key = key.toLowerCase();
  let alt = false;
  let ctrl = false;
  let meta = false;
  let shift = false;
  for (const mod of parts.slice(0, -1)) {
    if (/^(cmd|meta|m)$/i.test(mod)) meta = true;
    else if (/^a(lt)?$/i.test(mod)) alt = true;
    else if (/^(c|ctrl|control)$/i.test(mod)) ctrl = true;
    else if (/^s(hift)?$/i.test(mod)) shift = true;
    else if (/^mod$/i.test(mod)) {
      if (platform === "mac") meta = true;
      else ctrl = true;
    } else throw new Error(`Unrecognized modifier name: ${mod} in ${name}`);
  }
  return `${alt ? "Alt-" : ""}${ctrl ? "Ctrl-" : ""}${meta ? "Meta-" : ""}${shift ? "Shift-" : ""}${key}`;
}

/** The key a binding has on one platform, as CodeMirror picks it: the platform's own, else `key`. */
function platformKey(b: KeyBinding, platform: KeyPlatform): string | undefined {
  return b[platform] ?? b.key;
}

/** Every chord a binding takes on one platform, canonical: its key, plus Shift with it when the binding has a shift command. */
export function claimedKeys(b: KeyBinding, platform: KeyPlatform): string[] {
  const key = platformKey(b, platform);
  if (key === undefined) return [];
  const keys = [canonicalKey(key, platform)];
  if (b.shift) keys.push(canonicalKey(`Shift-${key}`, platform));
  return keys;
}

/** The chords the app's shortcuts take on one platform, canonical. */
export function registryKeys(platform: KeyPlatform): Set<string> {
  return new Set(
    SHORTCUTS.flatMap(shortcutChords)
      .filter(({ nonMac }) => !nonMac || platform !== "mac")
      // Accelerator to CodeMirror syntax: "CmdOrCtrl+Shift+S" → "Mod-Shift-S"
      .map(({ chord }) =>
        canonicalKey(chord.replace("CmdOrCtrl", "Mod").split("+").join("-"), platform)
      )
  );
}

const RESERVED: Record<KeyPlatform, Set<string>> = {
  mac: registryKeys("mac"),
  win: registryKeys("win"),
  linux: registryKeys("linux"),
};

/**
 * A keymap minus its keys on registry chords, platform by platform. A binding
 * that collides on some platforms keeps its key on the others, written out
 * per platform, since `key` would carry the chord everywhere. A Shift chord
 * that only a binding's shift command takes isn't filtered:
 * shortcutOverlap.test.ts catches that case instead.
 */
function withoutRegistryChords(keymap: readonly KeyBinding[]): KeyBinding[] {
  return keymap.flatMap((b) => {
    const keep = (p: KeyPlatform) => {
      const key = platformKey(b, p);
      return key !== undefined && !RESERVED[p].has(canonicalKey(key, p)) ? key : undefined;
    };
    const kept = { mac: keep("mac"), win: keep("win"), linux: keep("linux") };
    if (KEY_PLATFORMS.every((p) => kept[p] === platformKey(b, p))) return [b];
    return kept.mac || kept.win || kept.linux ? [{ ...b, key: undefined, ...kept }] : [];
  });
}

/**
 * CodeMirror's default keymap minus its keys on registry chords, which are
 * app-global: toggleComment (Mod-/) would otherwise claim the
 * shortcut-cheatsheet chord inside the editor, and toggleTabFocusMode
 * (Ctrl-m off mac) the source-mode chord; the editor would run them instead
 * of the app (useKeyboardShortcuts skips keys the editor ran). Derived from
 * the registry, so a future shortcut that collides with a CodeMirror default
 * frees its chord automatically. (searchKeymap chords are app-global too;
 * both editors leave that keymap out entirely.)
 */
export const appDefaultKeymap = withoutRegistryChords(defaultKeymap);
