import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { deferred } from "../mocks/async";
import { invoke, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useFile } from "../../hooks/useFile";

async function renderWithFile(path: string, content: string) {
  invoke.mockResolvedValueOnce(content); // open_document

  const hook = renderHook(() => useFile());
  await act(() => hook.result.current.openFile(path));
  return hook;
}

describe("useFile", () => {
  beforeEach(() => {
    resetTauriMocks();
  });

  it("starts with empty state", () => {
    const { result } = renderHook(() => useFile());

    expect(result.current.path).toBeNull();
    expect(result.current.content).toBe("");
    expect(result.current.isModified).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("opens a file and records it as recent", async () => {
    const { result } = await renderWithFile("/docs/hello.md", "# Hello");

    expect(invoke).toHaveBeenCalledWith("open_document", {
      path: "/docs/hello.md",
      recordRecent: true,
    });
    expect(result.current.path).toBe("/docs/hello.md");
    expect(result.current.content).toBe("# Hello");
    expect(result.current.isModified).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("reloads a file without recording it as recent", async () => {
    const { result } = await renderWithFile("/docs/hello.md", "# Hello");

    invoke.mockResolvedValueOnce("# Changed");
    await act(() => result.current.reloadFile());

    expect(invoke).toHaveBeenLastCalledWith("open_document", {
      path: "/docs/hello.md",
      recordRecent: false,
    });
    expect(result.current.content).toBe("# Changed");
    expect(result.current.isModified).toBe(false);
  });

  it("sets error when openFile fails", async () => {
    invoke.mockRejectedValueOnce("permission denied");

    const { result } = renderHook(() => useFile());
    await act(() => result.current.openFile("/secret.md"));

    expect(result.current.error).toBe("Failed to open file: permission denied");
    expect(result.current.path).toBeNull();
  });

  it("saves file and clears isModified", async () => {
    const { result } = await renderWithFile("/docs/file.md", "old content");

    act(() => result.current.markModified());
    expect(result.current.isModified).toBe(true);

    invoke.mockResolvedValueOnce(undefined); // write_file
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveFile("new content");
    });

    expect(saved).toBe(true);
    expect(invoke).toHaveBeenCalledWith("write_file", {
      path: "/docs/file.md",
      content: "new content",
    });
    expect(result.current.isModified).toBe(false);
    expect(result.current.content).toBe("new content");
  });

  it("returns false from saveFile when no path is set", async () => {
    const { result } = renderHook(() => useFile());

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveFile("content");
    });

    expect(saved).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("sets error when saveFile fails", async () => {
    const { result } = await renderWithFile("/docs/file.md", "content");

    invoke.mockRejectedValueOnce("disk full");
    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveFile("content");
    });

    expect(saved).toBe(false);
    expect(result.current.error).toBe("Failed to save file: disk full");
  });

  it("saves new file and updates path", async () => {
    invoke.mockResolvedValueOnce(undefined); // write_new_file

    const { result } = renderHook(() => useFile());

    let saved: boolean | undefined;
    await act(async () => {
      saved = await result.current.saveNewFile("/docs/new.md", "# New");
    });

    expect(saved).toBe(true);
    expect(invoke).toHaveBeenCalledWith("write_new_file", {
      path: "/docs/new.md",
      content: "# New",
    });
    expect(result.current.path).toBe("/docs/new.md");
    expect(result.current.content).toBe("# New");
  });

  it("bumps docVersion on open and reload, never on save", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");
    const opened = result.current.docVersion;

    invoke.mockResolvedValueOnce(undefined); // write_file
    await act(async () => {
      await result.current.saveFile("B");
    });
    expect(result.current.docVersion).toBe(opened);

    invoke.mockResolvedValueOnce("C"); // open_document (reload)
    await act(() => result.current.reloadFile());
    expect(result.current.docVersion).toBe(opened + 1);
  });

  it("keeps isModified when an edit lands while the save is in flight", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");
    act(() => result.current.markModified());

    const write = deferred();
    invoke.mockImplementationOnce(() => write.promise);
    let savePromise!: Promise<boolean>;
    act(() => {
      savePromise = result.current.saveFile("B");
    });

    // The keystroke outruns the write: it is not in the saved bytes.
    act(() => result.current.markModified());

    await act(async () => {
      write.resolve();
      await savePromise;
    });
    expect(result.current.isModified).toBe(true);
  });

  it("drops a save queued behind an open: its text belongs to the old document", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");
    act(() => result.current.markModified());

    const open = deferred<string>();
    invoke.mockImplementationOnce(() => open.promise);
    let openPromise!: Promise<void>;
    let savePromise!: Promise<boolean>;
    await act(async () => {
      openPromise = result.current.openFile("/docs/b.md");
      // An auto-save of a.md fires while b.md is still loading.
      savePromise = result.current.saveFile("A edited");
    });
    expect(invoke).toHaveBeenLastCalledWith("open_document", {
      path: "/docs/b.md",
      recordRecent: true,
    });

    let saved: boolean | undefined;
    await act(async () => {
      open.resolve("NEW");
      await openPromise;
      saved = await savePromise;
    });

    expect(saved).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("write_file", expect.anything());
    expect(result.current.path).toBe("/docs/b.md");
    expect(result.current.content).toBe("NEW");
    expect(result.current.isModified).toBe(false);
  });

  it("runs document commands one at a time, in the order issued (#119)", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");
    act(() => result.current.markModified());

    // Cmd+S lands while an auto-save is still writing.
    const autoSave = deferred();
    invoke.mockImplementationOnce(() => autoSave.promise);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      first = result.current.saveFile("older");
      second = result.current.saveFile("newer");
    });
    expect(invoke).toHaveBeenLastCalledWith("write_file", { path: "/docs/a.md", content: "older" });

    await act(async () => {
      autoSave.resolve();
      await Promise.all([first, second]);
    });
    expect(invoke).toHaveBeenLastCalledWith("write_file", { path: "/docs/a.md", content: "newer" });
    expect(result.current.content).toBe("newer");
  });

  it("a save queued behind Save As writes to the new path", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");

    const saveAs = deferred();
    invoke.mockImplementationOnce(() => saveAs.promise);
    let pending!: Promise<boolean[]>;
    await act(async () => {
      pending = Promise.all([
        result.current.saveNewFile("/docs/b.md", "B"),
        // Auto-save fires before the Save As write lands.
        result.current.saveFile("B"),
      ]);
    });

    await act(async () => {
      saveAs.resolve();
      await pending;
    });
    expect(invoke).toHaveBeenLastCalledWith("write_file", { path: "/docs/b.md", content: "B" });
    expect(result.current.path).toBe("/docs/b.md");
  });

  it("a reload queued behind Save As re-reads the new path", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");

    const saveAs = deferred();
    invoke.mockImplementationOnce(() => saveAs.promise);
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = Promise.all([
        result.current.saveNewFile("/docs/b.md", "B"),
        // An external change to a.md is noticed mid-Save As.
        result.current.reloadFile(),
      ]);
    });

    invoke.mockResolvedValueOnce("B on disk");
    await act(async () => {
      saveAs.resolve();
      await pending;
    });
    expect(invoke).toHaveBeenLastCalledWith("open_document", {
      path: "/docs/b.md",
      recordRecent: false,
    });
    expect(result.current.path).toBe("/docs/b.md");
  });

  it("a failed command doesn't hold up the ones queued behind it", async () => {
    const { result } = await renderWithFile("/docs/a.md", "A");

    invoke.mockRejectedValueOnce("disk full");
    let failed: boolean | undefined;
    let saved: boolean | undefined;
    await act(async () => {
      [failed, saved] = await Promise.all([
        result.current.saveFile("first"),
        result.current.saveFile("second"),
      ]);
    });

    expect([failed, saved]).toEqual([false, true]);
    expect(invoke).toHaveBeenLastCalledWith("write_file", {
      path: "/docs/a.md",
      content: "second",
    });
  });

  it("markModified is idempotent", () => {
    const { result } = renderHook(() => useFile());

    act(() => result.current.markModified());
    expect(result.current.isModified).toBe(true);

    act(() => result.current.markModified());
    expect(result.current.isModified).toBe(true);
  });

  it("clearError clears the error", async () => {
    invoke.mockRejectedValueOnce("fail");

    const { result } = renderHook(() => useFile());
    await act(() => result.current.openFile("/bad.md"));
    expect(result.current.error).not.toBeNull();

    act(() => result.current.clearError());
    expect(result.current.error).toBeNull();
  });
});
