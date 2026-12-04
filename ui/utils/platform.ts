/**
 * Single home for platform checks. Tauri's webview user agent names the OS on
 * every supported platform; functions (not module constants) so tests can
 * stub the userAgent getter per test.
 */
export function isMacPlatform(): boolean {
  return navigator.userAgent.includes("Mac");
}

/** The platforms CodeMirror resolves a binding's key for (its `mac`, `win` and `linux` fields). */
export type KeyPlatform = "mac" | "win" | "linux";
export const KEY_PLATFORMS: readonly KeyPlatform[] = ["mac", "win", "linux"];

/** The platform this webview runs on, in CodeMirror's terms. */
export function keyPlatform(): KeyPlatform {
  if (isMacPlatform()) return "mac";
  return navigator.userAgent.includes("Windows") ? "win" : "linux";
}

/** Cmd on macOS, Ctrl elsewhere: CodeMirror's Mod, as in Mod-click. */
export function isModKey(event: MouseEvent | KeyboardEvent): boolean {
  return isMacPlatform() ? event.metaKey : event.ctrlKey;
}
