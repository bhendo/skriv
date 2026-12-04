import { useEffect, useEffectEvent } from "react";
import { matchShortcut, type ShortcutHandlers, type ShortcutId } from "../utils/shortcuts";

/**
 * Global keydown dispatch for the shortcut registry (ui/utils/shortcuts.ts).
 * On macOS the webview sees the keydown before the native menu, so
 * preventDefault here is what keeps menu accelerators from double-firing
 * (see src-tauri/src/menu.rs).
 */
export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  const runShortcut = useEffectEvent((id: ShortcutId) => handlers[id]());

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // CodeMirror preventDefaults every key it runs; leave those to it (⌘B
      // bolds, #155). That also silences the menu's key equivalent (menu.rs).
      if (e.defaultPrevented) return;
      const id = matchShortcut(e);
      if (id) {
        e.preventDefault();
        runShortcut(id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
