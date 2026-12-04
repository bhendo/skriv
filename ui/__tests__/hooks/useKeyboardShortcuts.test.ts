import { beforeEach, describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useKeyboardShortcuts } from "../../hooks/useKeyboardShortcuts";
import { type ShortcutId } from "../../utils/shortcuts";
import { MAC_UA, WINDOWS_UA, makeShortcutHandlers, stubPlatform } from "../mocks/shortcuts";

/** Fire a keydown from the page, as a key typed into it would bubble up to window. */
function fireKey(key: string, opts: Partial<KeyboardEventInit> = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
  document.body.dispatchEvent(event);
  return event;
}

/** Fire a keydown that a handler below window claims on the way up, as CodeMirror does for a key it ran. */
function fireClaimedKey(key: string, opts: Partial<KeyboardEventInit> = {}): void {
  const claim = (e: Event) => e.preventDefault();
  document.body.addEventListener("keydown", claim);
  try {
    fireKey(key, opts);
  } finally {
    document.body.removeEventListener("keydown", claim);
  }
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
const CTRL = { ctrlKey: true };

describe("useKeyboardShortcuts", () => {
  // The matcher checks the platform's own primary modifier, so each case
  // names its platform; jsdom's user agent names neither.
  beforeEach(() => stubPlatform(MAC_UA));

  it.each<[chord: string, key: string, init: Partial<KeyboardEventInit>, fires: ShortcutId]>([
    ["Cmd+S", "s", META, "save"],
    ["Cmd+Shift+S", "s", META_SHIFT, "save-as"],
    ["Cmd+O", "o", META, "open"],
    ["Cmd+N", "n", META, "new-window"],
    ["Cmd+Q", "q", META, "quit"],
    ["Cmd+F", "f", META, "find"],
    // Alt turns the key into "ƒ" on mac hardware; the binding matches on code
    ["Cmd+Alt+F", "ƒ", { ...META, altKey: true, code: "KeyF" }, "replace"],
    ["Cmd+G", "g", META, "find-next"],
    ["Cmd+Shift+G", "G", META_SHIFT, "find-prev"],
    ["Cmd+B", "b", META, "toggle-sidebar"],
    ["Cmd+/", "/", META, "toggle-source-mode"],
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

  // Unclaimed, WKWebView hands the key on to the menu item. shortcuts.test.ts
  // checks the registry against every predefined item's key.
  it.each([
    ["Cmd+H", "h", "Hide"],
    ["Cmd+M", "m", "Window ▸ Minimize"],
  ])("%s is left to macOS %s", (_chord, key) => {
    const handlers = renderShortcuts();

    const event = fireKey(key, META);

    expectOnly(handlers, null);
    expect(event.defaultPrevented).toBe(false);
  });

  // macOS text editing moves the cursor with Ctrl+letter, and CodeMirror binds
  // those keys there: Ctrl+N is "next line", not New Window (#155).
  it.each(["n", "o", "f", "b"])("Ctrl+%s on mac is left to text editing", (key) => {
    const handlers = renderShortcuts();

    fireKey(key, CTRL);

    expectOnly(handlers, null);
  });

  it("Ctrl+Cmd+F on mac is left to Enter Full Screen", () => {
    const handlers = renderShortcuts();

    fireKey("f", { metaKey: true, ctrlKey: true });

    expectOnly(handlers, null);
  });

  it("a key the editor already handled is left to it", () => {
    // ⌘B in the editor bolds; the sidebar toggle must not run as well (#155)
    const handlers = renderShortcuts();

    fireClaimedKey("b", META);

    expectOnly(handlers, null);
  });
});

describe("useKeyboardShortcuts off mac", () => {
  beforeEach(() => stubPlatform(WINDOWS_UA));

  it.each<[chord: string, key: string, init: Partial<KeyboardEventInit>, fires: ShortcutId]>([
    ["Ctrl+S", "s", CTRL, "save"],
    ["Ctrl+/", "/", CTRL, "toggle-source-mode"],
    ["Ctrl+Shift+L", "L", { ...CTRL, shiftKey: true }, "toggle-outline"],
    // The non-mac chord where the convention differs
    ["Ctrl+H", "h", CTRL, "replace"],
    ["Ctrl+Alt+F", "f", { ...CTRL, altKey: true, code: "KeyF" }, "replace"],
  ])("%s fires %s", (_chord, key, init, fires) => {
    const handlers = renderShortcuts();

    fireKey(key, init);

    expectOnly(handlers, fires);
  });

  it("the Windows or Super key is not the primary modifier", () => {
    const handlers = renderShortcuts();

    fireKey("s", META);

    expectOnly(handlers, null);
  });
});
