/**
 * App-wide on/off preferences in localStorage, shared by every window, until
 * the settings view (#20) exists.
 */
export interface BoolPref {
  load(): boolean;
  store(value: boolean): void;
}

/** A preference stored as "1" or "0"; no value, or any other, reads as `fallback`. */
export function boolPref(key: string, fallback: boolean): BoolPref {
  return {
    load() {
      try {
        const value = localStorage.getItem(key);
        return value === "1" ? true : value === "0" ? false : fallback;
      } catch {
        // localStorage can throw in locked-down webviews; fail toward the default.
        return fallback;
      }
    },
    store(value) {
      try {
        localStorage.setItem(key, value ? "1" : "0");
      } catch {
        // Nothing to do: the toggle simply won't persist.
      }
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
