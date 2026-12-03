import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useKeyboardShortcuts } from "../../hooks/useKeyboardShortcuts";
import { type ShortcutId } from "../../utils/shortcuts";
import { MAC_UA, WINDOWS_UA, makeShortcutHandlers, stubPlatform } from "../mocks/shortcuts";

function fireKey(key: string, opts: Partial<KeyboardEventInit> = {}): void {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...opts,
    })
  );
}

type Handlers = ReturnType<typeof makeShortcutHandlers>;

/** Assert that exactly the named handler fired (or none, for null). */
function expectOnly(handlers: Handlers, id: ShortcutId | null) {
  for (const [name, fn] of Object.entries(handlers)) {
    if (name === id) {
      expect(fn, `${name} should have fired`).toHaveBeenCalledOnce();
    } else {
      expect(fn, `${name} should not have fired`).not.toHaveBeenCalled();
    }
  }
}

function renderShortcuts() {
  const handlers = makeShortcutHandlers();
  renderHook(() => useKeyboardShortcuts(handlers));
  return handlers;
}

const META = { metaKey: true };
const META_SHIFT = { metaKey: true, shiftKey: true };

describe("useKeyboardShortcuts", () => {
  it.each<[chord: string, key: string, init: Partial<KeyboardEventInit>, fires: ShortcutId]>([
    ["Cmd+S", "s", META, "save"],
    ["Cmd+Shift+S", "s", META_SHIFT, "save-as"],
    ["Cmd+O", "o", META, "open"],
    ["Cmd+N", "n", META, "new-window"],
    ["Cmd+Q", "q", META, "quit"],
    ["Cmd+M", "m", META, "toggle-source-mode"],
    ["Cmd+F", "f", META, "find"],
    // Alt turns the key into "ƒ" on mac hardware; the binding matches on code
    ["Cmd+Alt+F", "ƒ", { ...META, altKey: true, code: "KeyF" }, "replace"],
    ["Cmd+G", "g", META, "find-next"],
    ["Cmd+Shift+G", "G", META_SHIFT, "find-prev"],
    ["Cmd+B", "b", META, "toggle-sidebar"],
    ["Cmd+/", "/", META, "keyboard-shortcuts"],
    ["Cmd+Shift+L", "l", META_SHIFT, "toggle-outline"],
    ["Cmd+Shift+L with an uppercase key", "L", META_SHIFT, "toggle-outline"],
  ])("%s fires %s", (_chord, key, init, fires) => {
    const handlers = renderShortcuts();

    fireKey(key, init);

    expectOnly(handlers, fires);
  });

  it.each<[chord: string, key: string, init: Partial<KeyboardEventInit>]>([
    ["S without the primary modifier", "s", {}],
    ["Cmd+L without Shift", "l", META],
  ])("%s does nothing", (_chord, key, init) => {
    const handlers = renderShortcuts();

    fireKey(key, init);

    expectOnly(handlers, null);
  });

  it("Ctrl+H fires replace on non-mac platforms", () => {
    stubPlatform(WINDOWS_UA);
    const handlers = renderShortcuts();

    fireKey("h", { ctrlKey: true });

    expectOnly(handlers, "replace");
  });

  it("Cmd+H is left to macOS Hide", () => {
    stubPlatform(MAC_UA);
    const handlers = renderShortcuts();

    fireKey("h", META);

    expectOnly(handlers, null);
  });
});
