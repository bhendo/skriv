import { describe, it, expect, afterEach, vi } from "vitest";
import { isModKey } from "../../utils/platform";
import { MAC_UA, WINDOWS_UA, stubPlatform } from "../mocks/shortcuts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isModKey", () => {
  it("is Cmd on macOS and Ctrl elsewhere", () => {
    const cmd = new MouseEvent("mousedown", { metaKey: true });
    const ctrl = new MouseEvent("mousedown", { ctrlKey: true });
    stubPlatform(MAC_UA);
    expect([isModKey(cmd), isModKey(ctrl)]).toEqual([true, false]);
    stubPlatform(WINDOWS_UA);
    expect([isModKey(cmd), isModKey(ctrl)]).toEqual([false, true]);
  });
});
