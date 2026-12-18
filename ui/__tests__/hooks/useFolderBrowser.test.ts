import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { deferred } from "../mocks/async";
import { answer, folderListing } from "../mocks/folder";
import { invoke, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useFolderBrowser } from "../../hooks/useFolderBrowser";
import type { FolderListing } from "../../types/folder";

const NOTES = folderListing("/notes", "/", { files: ["current.md"] });
const DRAFTS = folderListing("/notes/drafts", "/notes", { files: ["idea.md"] });
const OTHER = folderListing("/other", "/", { files: ["else.md"] });

type Answer = FolderListing | Error | Promise<FolderListing> | null;

/** Answer list_document_folder by document and list_folder by location. */
function mockBackend(docs: Record<string, Answer>, folders: Record<string, Answer> = {}) {
  invoke.mockImplementation((cmd: unknown, args?: Record<string, unknown>) => {
    if (cmd === "list_document_folder") return answer(docs[args?.path as string]);
    if (cmd === "list_folder") return answer(folders[args?.location as string]);
    return Promise.resolve(null);
  });
}

const DOC = "/notes/current.md";

/** The hook for a document, once its folder has listed. */
async function renderAnchored(path = DOC) {
  const hook = renderHook(({ doc }) => useFolderBrowser(doc), {
    initialProps: { doc: path as string | null },
  });
  await waitFor(() => expect(hook.result.current.listing).not.toBeNull());
  return hook;
}

describe("useFolderBrowser (#183)", () => {
  beforeEach(resetTauriMocks);

  it("starts in the document's folder", async () => {
    mockBackend({ [DOC]: NOTES });
    const { result } = await renderAnchored();

    expect(invoke).toHaveBeenCalledWith("list_document_folder", { path: DOC });
    expect(result.current.listing).toEqual(NOTES);
    expect(result.current.docFolder).toBe("/notes");
    expect(result.current.error).toBeNull();
  });

  it("lists nothing without a document", () => {
    const { result } = renderHook(() => useFolderBrowser(null));

    expect(invoke).not.toHaveBeenCalled();
    expect(result.current.listing).toBeNull();
  });

  it("moves to another folder and leaves the document's alone", async () => {
    mockBackend({ [DOC]: NOTES }, { "/notes/drafts": DRAFTS });
    const { result } = await renderAnchored();

    act(() => result.current.navigate("/notes/drafts"));

    await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));
    expect(invoke).toHaveBeenLastCalledWith("list_folder", { location: "/notes/drafts" });
    expect(result.current.docFolder).toBe("/notes");
  });

  it("returns to the document's folder when the document changes", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({ [DOC]: NOTES, "/other/else.md": slow.promise }, { "/notes/drafts": DRAFTS });
    const { result, rerender } = await renderAnchored();
    act(() => result.current.navigate("/notes/drafts"));
    await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));

    rerender({ doc: "/other/else.md" });
    // The last listing stays up until the new one arrives
    expect(result.current.listing).toEqual(DRAFTS);

    await act(async () => slow.resolve(OTHER));
    expect(result.current.listing).toEqual(OTHER);
    expect(result.current.docFolder).toBe("/other");
  });

  it("keeps the folder shown when a hop fails, and says why", async () => {
    mockBackend(
      { [DOC]: NOTES },
      { "/": new Error("Failed to read directory '/': denied"), "/notes/drafts": DRAFTS }
    );
    const { result } = await renderAnchored();

    act(() => result.current.navigate("/"));
    await waitFor(() => expect(result.current.error).toBe("Failed to read directory '/': denied"));
    expect(result.current.listing).toEqual(NOTES);

    // The next hop that works clears it
    act(() => result.current.navigate("/notes/drafts"));
    await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));
    expect(result.current.error).toBeNull();
  });

  it("clears the list when the new document's folder can't be listed", async () => {
    mockBackend({ [DOC]: NOTES, "s3://bucket/a/plan.md": new Error("AccessDenied") });
    const { result, rerender } = await renderAnchored();

    rerender({ doc: "s3://bucket/a/plan.md" });

    await waitFor(() => expect(result.current.error).toBe("AccessDenied"));
    expect(result.current.listing).toBeNull();
    expect(result.current.docFolder).toBeNull();
  });

  it("takes no answer as nothing listed", async () => {
    invoke.mockResolvedValue(null);
    const { result } = renderHook(() => useFolderBrowser(DOC));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await act(async () => {});

    act(() => result.current.navigate("/notes/drafts"));
    await act(async () => {});

    expect(result.current.listing).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("drops a listing that a later hop overtook", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({ [DOC]: NOTES }, { "/slow": slow.promise, "/notes/drafts": DRAFTS });
    const { result } = await renderAnchored();

    act(() => result.current.navigate("/slow"));
    act(() => result.current.navigate("/notes/drafts"));
    await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));

    await act(async () => slow.resolve(folderListing("/slow", "/", { files: ["stale.md"] })));
    expect(result.current.listing).toEqual(DRAFTS);
  });

  // The way back must lead to the open document's folder, not the last one's.
  it("still learns the new document's folder when a hop overtakes its listing", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({ [DOC]: NOTES, "/other/else.md": slow.promise }, { "/notes/drafts": DRAFTS });
    const { result, rerender } = await renderAnchored();

    rerender({ doc: "/other/else.md" });
    act(() => result.current.navigate("/notes/drafts"));
    await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));
    expect(result.current.docFolder).toBe("/notes");

    await act(async () => slow.resolve(OTHER));
    expect(result.current.listing).toEqual(DRAFTS);
    expect(result.current.docFolder).toBe("/other");
  });

  describe("when the window regains focus", () => {
    const focus = () => act(() => void window.dispatchEvent(new Event("focus")));
    const listed = (cmd: string) => invoke.mock.calls.filter(([name]) => name === cmd);

    it("lists the folder shown again", async () => {
      mockBackend({ [DOC]: NOTES }, { "/notes/drafts": DRAFTS });
      const { result } = await renderAnchored();
      act(() => result.current.navigate("/notes/drafts"));
      await waitFor(() => expect(result.current.listing).toEqual(DRAFTS));

      const changed = { ...DRAFTS, files: [] };
      mockBackend({ [DOC]: NOTES }, { "/notes/drafts": changed });
      focus();

      await waitFor(() => expect(result.current.listing).toEqual(changed));
      expect(result.current.docFolder).toBe("/notes");
    });

    it("keeps the listing when the refetch fails", async () => {
      mockBackend({ [DOC]: NOTES }, { "/notes": new Error("gone") });
      const { result } = await renderAnchored();

      focus();

      await waitFor(() => expect(result.current.error).toBe("gone"));
      expect(result.current.listing).toEqual(NOTES);
    });

    it("asks for the document's folder again when nothing is listed", async () => {
      mockBackend({ [DOC]: new Error("expired") });
      const { result } = renderHook(() => useFolderBrowser(DOC));
      await waitFor(() => expect(result.current.error).toBe("expired"));

      mockBackend({ [DOC]: NOTES });
      focus();

      await waitFor(() => expect(result.current.listing).toEqual(NOTES));
      expect(result.current.error).toBeNull();
    });

    // A refetch would overtake the hop on its way and drop its answer.
    it("leaves a request that is running alone", async () => {
      const slow = deferred<FolderListing>();
      mockBackend({ [DOC]: NOTES }, { "/notes/drafts": slow.promise });
      const { result } = await renderAnchored();
      act(() => result.current.navigate("/notes/drafts"));

      focus();
      expect(listed("list_folder")).toHaveLength(1);

      await act(async () => slow.resolve(DRAFTS));
      expect(result.current.listing).toEqual(DRAFTS);
    });
  });
});
