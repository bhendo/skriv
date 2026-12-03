import { openUrl } from "@tauri-apps/plugin-opener";

/** Schemes the opener plugin's default scope lets the app hand to the OS. */
const OPENABLE_URL = /^(?:https?|mailto|tel):/i;

/**
 * Open `url` in its default app when its scheme is one the app may open.
 * Returns whether it did, so a caller can fall back to its own click handling.
 */
export function openExternalUrl(url: string | undefined): boolean {
  if (!url || !OPENABLE_URL.test(url)) return false;
  openUrl(url).catch((err: unknown) => console.error(`Failed to open ${url}:`, err));
  return true;
}
