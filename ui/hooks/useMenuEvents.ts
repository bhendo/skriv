import { useEffect, useEffectEvent } from "react";
import {
  MENU_EVENT_SHORTCUTS,
  menuEventName,
  type ShortcutHandlers,
  type ShortcutId,
} from "../utils/shortcuts";
import { listenWindow } from "./useWindowEvent";

/**
 * Bridge native menu items to frontend handlers, for every registry shortcut
 * with an event-emitting menu item (ui/utils/shortcuts.ts). The Rust menu
 * handler emits these events to the focused window only
 * (src-tauri/src/menu.rs), so the listeners are window-scoped.
 */
export function useMenuEvents(handlers: ShortcutHandlers) {
  const runShortcut = useEffectEvent((id: ShortcutId) => handlers[id]());

  useEffect(() => {
    const cleanups = MENU_EVENT_SHORTCUTS.map((shortcut) =>
      listenWindow(menuEventName(shortcut.id), () => runShortcut(shortcut.id))
    );
    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);
}
