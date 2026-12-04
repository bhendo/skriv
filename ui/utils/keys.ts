import type { KeyPlatform } from "./platform";

interface Modifiers {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

/** The one spelling of a key: modifiers in Alt-Ctrl-Meta-Shift order, a single character lowercased. */
function keyName({ alt, ctrl, meta, shift }: Modifiers, key: string): string {
  const name = key.length === 1 ? key.toLowerCase() : key;
  return `${alt ? "Alt-" : ""}${ctrl ? "Ctrl-" : ""}${meta ? "Meta-" : ""}${shift ? "Shift-" : ""}${name}`;
}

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
  const mods: Modifiers = { alt: false, ctrl: false, meta: false, shift: false };
  for (const mod of parts.slice(0, -1)) {
    if (/^(cmd|meta|m)$/i.test(mod)) mods.meta = true;
    else if (/^a(lt)?$/i.test(mod)) mods.alt = true;
    else if (/^(c|ctrl|control)$/i.test(mod)) mods.ctrl = true;
    else if (/^s(hift)?$/i.test(mod)) mods.shift = true;
    else if (/^mod$/i.test(mod)) {
      if (platform === "mac") mods.meta = true;
      else mods.ctrl = true;
    } else throw new Error(`Unrecognized modifier name: ${mod} in ${name}`);
  }
  return keyName(mods, parts[parts.length - 1]);
}

/**
 * A key in canonicalKey's spelling, for people: mac symbols in the platform's
 * ⌃⌥⇧⌘ order, Ctrl+Alt+Shift+X text elsewhere.
 */
export function displayKey(canonical: string, platform: KeyPlatform): string {
  const parts = canonical.split(/-(?!$)/);
  const mods = new Set(parts.slice(0, -1));
  const last = parts[parts.length - 1];
  const key = last.length === 1 ? last.toUpperCase() : last;
  if (platform === "mac") {
    const symbols: Array<[string, string]> = [
      ["Ctrl", "⌃"],
      ["Alt", "⌥"],
      ["Shift", "⇧"],
      ["Meta", "⌘"],
    ];
    return symbols.map(([mod, symbol]) => (mods.has(mod) ? symbol : "")).join("") + key;
  }
  return [...["Ctrl", "Alt", "Shift", "Meta"].filter((mod) => mods.has(mod)), key].join("+");
}

/**
 * A keydown in canonicalKey's spelling, every modifier it holds included. With
 * Alt held, a letter comes from e.code: on mac hardware Alt rewrites e.key
 * (Alt+F reports "ƒ").
 */
export function eventKey(e: KeyboardEvent): string {
  const letter = e.altKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : undefined;
  return keyName(
    { alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey },
    letter ?? e.key
  );
}
