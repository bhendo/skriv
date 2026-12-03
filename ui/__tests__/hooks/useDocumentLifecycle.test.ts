import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { invoke, listen, fireListeners, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ listen }) }));

import { useDocumentLifecycle } from "../../hooks/useDocumentLifecycle";

interface Props {
  isModified: boolean;
  docVersion: number;
}

function renderLifecycle(initial: Partial<Props> = {}) {
  const openFile = vi.fn(() => Promise.resolve());
  const reloadFile = vi.fn(() => Promise.resolve());
  const hook = renderHook(
    (props: Props) => useDocumentLifecycle({ ...props, openFile, reloadFile }),
    { initialProps: { isModified: false, docVersion: 1, ...initial } }
  );
  return { ...hook, openFile, reloadFile };
}

describe("useDocumentLifecycle", () => {
  beforeEach(() => {
    resetTauriMocks();
    invoke.mockResolvedValue(null); // get_opened_file: nothing to open
  });

  it("opens the file the window was launched with", async () => {
    invoke.mockResolvedValueOnce("/docs/launch.md");
    const { openFile } = renderLifecycle({ docVersion: 0 });

    await vi.waitFor(() => expect(openFile).toHaveBeenCalledWith("/docs/launch.md"));
    expect(invoke).toHaveBeenCalledWith("get_opened_file");
  });

  it("opens files the backend sends to this window", async () => {
    const { openFile } = renderLifecycle();
    await act(() => fireListeners("file-opened", "/docs/b.md"));
    expect(openFile).toHaveBeenCalledWith("/docs/b.md");
  });

  it("reloads a clean document changed outside the app", async () => {
    const { result, reloadFile } = renderLifecycle();
    await act(() => fireListeners("file-changed"));

    expect(reloadFile).toHaveBeenCalledOnce();
    expect(result.current.showReloadBanner).toBe(false);
  });

  it("asks before reloading over unsaved edits", async () => {
    const { result, reloadFile } = renderLifecycle({ isModified: true });
    await act(() => fireListeners("file-changed"));

    expect(reloadFile).not.toHaveBeenCalled();
    expect(result.current.showReloadBanner).toBe(true);

    act(() => result.current.reload());
    expect(reloadFile).toHaveBeenCalledOnce();
    expect(result.current.showReloadBanner).toBe(false);
  });

  it("hides the banner when another document replaces this one", async () => {
    const { result, rerender } = renderLifecycle({ isModified: true });
    await act(() => fireListeners("file-changed"));
    expect(result.current.showReloadBanner).toBe(true);

    rerender({ isModified: false, docVersion: 2 });
    expect(result.current.showReloadBanner).toBe(false);
  });
});
