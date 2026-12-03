import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { listen, fireListeners, resetTauriMocks } from "../mocks/tauri";

// Menu events use a window-scoped listener; route it through the shared
// listen mock so tests can fire events from the listeners map.
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ listen }),
}));

import { useMenuEvents } from "../../hooks/useMenuEvents";
import { MENU_EVENT_SHORTCUTS, menuEventName } from "../../utils/shortcuts";
import { makeShortcutHandlers } from "../mocks/shortcuts";

/** [event, shortcut id] for every menu item that emits an event. */
const MENU_EVENTS = MENU_EVENT_SHORTCUTS.map((s) => [menuEventName(s.id), s.id] as const);

describe("useMenuEvents", () => {
  beforeEach(resetTauriMocks);

  it("listens once for each menu event", () => {
    renderHook(() => useMenuEvents(makeShortcutHandlers()));

    expect(listen).toHaveBeenCalledTimes(MENU_EVENTS.length);
    // Missing from the hand-written list this table replaced.
    expect(listen).toHaveBeenCalledWith("menu-toggle-auto-save", expect.any(Function));
  });

  it("does not listen for shortcuts without an event-emitting menu item", () => {
    renderHook(() => useMenuEvents(makeShortcutHandlers()));

    // new-window is handled natively in Rust; find-next has no menu item.
    expect(listen).not.toHaveBeenCalledWith(menuEventName("new-window"), expect.any(Function));
    expect(listen).not.toHaveBeenCalledWith(menuEventName("find-next"), expect.any(Function));
  });

  it.each(MENU_EVENTS)("%s dispatches to %s only", async (event, handlerName) => {
    const handlers = makeShortcutHandlers();
    renderHook(() => useMenuEvents(handlers));

    await fireListeners(event);

    for (const [name, fn] of Object.entries(handlers)) {
      if (name === handlerName) {
        expect(fn).toHaveBeenCalledOnce();
      } else {
        expect(fn).not.toHaveBeenCalled();
      }
    }
  });

  it("uses the latest handlers after rerender", async () => {
    const first = makeShortcutHandlers();
    const second = makeShortcutHandlers();
    const { rerender } = renderHook(({ handlers }) => useMenuEvents(handlers), {
      initialProps: { handlers: first },
    });

    rerender({ handlers: second });
    await fireListeners("menu-save");

    expect(first.save).not.toHaveBeenCalled();
    expect(second.save).toHaveBeenCalledOnce();
  });
});
