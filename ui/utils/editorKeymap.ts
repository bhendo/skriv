import { defaultKeymap } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import { canonicalKey } from "./keys";
import { KEY_PLATFORMS, type KeyPlatform } from "./platform";
import { registryKeys } from "./shortcuts";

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

/**
 * A keymap minus its keys on registry chords, platform by platform. A binding
 * that collides on some platforms keeps its key on the others, written out
 * per platform, since `key` would carry the chord everywhere. A Shift chord
 * that only a binding's shift command takes isn't filtered:
 * shortcutOverlap.test.ts catches that case instead.
 */
export function withoutRegistryChords(keymap: readonly KeyBinding[]): KeyBinding[] {
  return keymap.flatMap((b) => {
    const keep = (p: KeyPlatform) => {
      const key = platformKey(b, p);
      return key !== undefined && !registryKeys(p).has(canonicalKey(key, p)) ? key : undefined;
    };
    const kept = { mac: keep("mac"), win: keep("win"), linux: keep("linux") };
    if (KEY_PLATFORMS.every((p) => kept[p] === platformKey(b, p))) return [b];
    return kept.mac || kept.win || kept.linux ? [{ ...b, key: undefined, ...kept }] : [];
  });
}

/**
 * CodeMirror's default keymap minus its keys on registry chords, which are
 * app-global: toggleComment (Mod-/) would otherwise claim the source-mode
 * chord inside the editor, and the editor would run it instead of the app
 * (useKeyboardShortcuts skips keys the editor ran). Derived from
 * the registry, so a future shortcut that collides with a CodeMirror default
 * frees its chord automatically. (searchKeymap chords are app-global too;
 * both editors leave that keymap out entirely.)
 */
export const appDefaultKeymap = withoutRegistryChords(defaultKeymap);
