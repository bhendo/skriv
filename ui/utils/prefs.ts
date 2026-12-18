/**
 * App-wide on/off preferences in localStorage, shared by every window, until
 * the settings view (#20) exists.
 */
export interface BoolPref {
  load(): boolean;
  store(value: boolean): void;
}

/** A preference stored as a string; `fallback` when unset or unreadable. */
export function stringPref(key: string, fallback: string) {
  return {
    load(): string {
      try {
        return localStorage.getItem(key) ?? fallback;
      } catch {
        // localStorage can throw in locked-down webviews; fail toward the default.
        return fallback;
      }
    },
    store(value: string) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Nothing to do: the value simply won't persist.
      }
    },
  };
}

/** A preference stored as "1" or "0"; no value, or any other, reads as `fallback`. */
export function boolPref(key: string, fallback: boolean): BoolPref {
  const stored = stringPref(key, "");
  return {
    load() {
      const value = stored.load();
      return value === "1" ? true : value === "0" ? false : fallback;
    },
    store(value) {
      stored.store(value ? "1" : "0");
    },
  };
}

/**
 * Auto-save, on by default. Read at decision time (not cached in React
 * state) so every window of the app follows a toggle immediately.
 */
export const autoSavePref = boolPref("skriv:auto-save", true);

/**
 * Whether the Files panel and the outline are open (#156). Each window keeps
 * its own state; a new one starts the way the last toggle left them, and the
 * first opens with the outline and without Files.
 */
export const filesOpenPref = boolPref("skriv:files-open", false);
export const outlineOpenPref = boolPref("skriv:outline-open", true);

/** Where Open from S3 last browsed (#180); "" is the bucket list. */
export const s3LocationPref = stringPref("skriv:s3-location", "");
