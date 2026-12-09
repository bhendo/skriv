import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFilesPanel } from "../../hooks/useFilesPanel";
import { filesOpenPref } from "../../utils/prefs";

// The sizes skriv.css gives below 1400 px: Files fits beside the 860 px
// column from a 1236 px window.
const ROOM = 1280;
const NO_ROOM = 1200;

function resizeTo(width: number): void {
  window.innerWidth = width;
  window.dispatchEvent(new Event("resize"));
}

describe("useFilesPanel (#164)", () => {
  beforeEach(() => {
    localStorage.clear();
    const root = document.documentElement.style;
    root.setProperty("--skriv-files-width", "256px");
    root.setProperty("--skriv-editor-max-width", "860px");
    root.setProperty("--skriv-editor-padding-x", "60px");
    window.innerWidth = ROOM;
  });

  afterEach(() => {
    document.documentElement.removeAttribute("style");
  });

  it("docks where there's room, as the stored preference says", () => {
    filesOpenPref.store(true);
    const { result } = renderHook(() => useFilesPanel());
    expect(result.current.mode).toBe("docked");

    act(() => result.current.toggle());
    expect(result.current.mode).toBe("closed");
    expect(filesOpenPref.load()).toBe(false);
  });

  it("floats where there isn't, storing nothing", () => {
    window.innerWidth = NO_ROOM;
    const { result } = renderHook(() => useFilesPanel());
    expect(result.current.mode).toBe("closed");

    act(() => result.current.toggle());
    expect(result.current.mode).toBe("floating");
    expect(filesOpenPref.load()).toBe(false);

    act(() => result.current.toggle());
    expect(result.current.mode).toBe("closed");

    act(() => result.current.toggle());
    act(() => result.current.closeFloating());
    expect(result.current.mode).toBe("closed");
  });

  it("stays out of the way where there isn't room, even when stored open", () => {
    filesOpenPref.store(true);
    window.innerWidth = NO_ROOM;
    const { result } = renderHook(() => useFilesPanel());

    expect(result.current.mode).toBe("closed");
  });

  it("follows the window across the line", () => {
    filesOpenPref.store(true);
    const { result } = renderHook(() => useFilesPanel());

    act(() => resizeTo(NO_ROOM));
    expect(result.current.mode).toBe("closed");

    act(() => resizeTo(ROOM));
    expect(result.current.mode).toBe("docked");
  });

  it("drops a floating Files when the window grows room for it", () => {
    window.innerWidth = NO_ROOM;
    const { result } = renderHook(() => useFilesPanel());
    act(() => result.current.toggle());
    expect(result.current.mode).toBe("floating");

    act(() => resizeTo(ROOM));
    expect(result.current.mode).toBe("closed");

    // Back below the line, it doesn't come back on its own
    act(() => resizeTo(NO_ROOM));
    expect(result.current.mode).toBe("closed");
  });
});
