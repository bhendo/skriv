import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { deferred } from "../mocks/async";
import { answer, folderListing } from "../mocks/folder";
import { DISK, DRAFTS, NOTES, OLD, OTHER, WORK, drawRows } from "../mocks/tree";
import { invoke, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useFileTree, type FileTree } from "../../hooks/useFileTree";
import type { FolderListing } from "../../types/folder";

type Answer = FolderListing | Error | Promise<FolderListing> | null;

const DOC = "/notes/current.md";
const DOCS: Record<string, Answer> = {
  [DOC]: NOTES,
  "/notes/drafts/idea.md": DRAFTS,
  "/notes/drafts/old/first.md": OLD,
  "/other/else.md": OTHER,
};
const FOLDERS: Record<string, Answer> = {
  "/": DISK,
  "/notes": NOTES,
  "/notes/drafts": DRAFTS,
  "/notes/drafts/old": OLD,
  "/notes/work": WORK,
  "/other": OTHER,
};

/** Answer list_document_folder by document and list_folder by location. */
function mockBackend(docs: Record<string, Answer> = {}, folders: Record<string, Answer> = {}) {
  const byDoc = { ...DOCS, ...docs };
  const byLocation = { ...FOLDERS, ...folders };
  invoke.mockImplementation((cmd: unknown, args?: Record<string, unknown>) => {
    if (cmd === "list_document_folder") return answer(byDoc[args?.path as string]);
    if (cmd === "list_folder") return answer(byLocation[args?.location as string]);
    return Promise.resolve(null);
  });
}

/** The locations list_folder was asked for, in order. */
function listed(): string[] {
  return invoke.mock.calls
    .filter(([cmd]) => cmd === "list_folder")
    .map(([, args]) => (args as { location: string }).location);
}

const drawn = (tree: FileTree) => drawRows(tree.rows);

/**
 * waitFor, asking again sooner: a hook renders no DOM whose change would
 * wake it, so each wait would otherwise sit out a 50 ms interval.
 */
const soon = (check: () => void) => waitFor(check, { interval: 2 });

function renderTree(doc: string | null = DOC, active = true) {
  return renderHook((props) => useFileTree(props.doc, props.active), {
    initialProps: { doc, active },
  });
}

/** The hook for a document with Files open, once its folder has listed. */
async function renderAnchored(doc = DOC) {
  const hook = renderTree(doc);
  await soon(() => expect(hook.result.current.root).not.toBeNull());
  return hook;
}

const focus = () => act(() => void window.dispatchEvent(new Event("focus")));

describe("useFileTree (#185)", () => {
  beforeEach(() => {
    resetTauriMocks();
    mockBackend();
  });

  it("starts at the document's folder", async () => {
    const { result } = await renderAnchored();

    expect(invoke).toHaveBeenCalledWith("list_document_folder", { path: DOC });
    expect(result.current.root).toBe("/notes");
    expect(result.current.rootName).toBe("notes");
    expect(result.current.canGoUp).toBe(true);
    expect(result.current.error).toBeNull();
    expect(drawn(result.current)).toEqual(["▸ drafts", "▸ work", "current.md"]);
  });

  it("lists nothing without a document", () => {
    const { result } = renderTree(null);

    expect(invoke).not.toHaveBeenCalled();
    expect(result.current.root).toBeNull();
    expect(result.current.rows).toEqual([]);
  });

  it("opens a folder in place, and closes it", async () => {
    const { result } = await renderAnchored();

    act(() => result.current.toggle("/notes/drafts"));
    expect(drawn(result.current)).toEqual(["▾ drafts", "  (Loading…)", "▸ work", "current.md"]);

    await soon(() =>
      expect(drawn(result.current)).toEqual([
        "▾ drafts",
        "  ▸ old",
        "  idea.md",
        "▸ work",
        "current.md",
      ])
    );
    expect(listed()).toEqual(["/notes/drafts"]);

    act(() => result.current.toggle("/notes/drafts"));
    expect(drawn(result.current)).toEqual(["▸ drafts", "▸ work", "current.md"]);
  });

  it("lists a folder afresh each time it opens, showing what it held meanwhile", async () => {
    const { result } = await renderAnchored();
    act(() => result.current.toggle("/notes/work"));
    await soon(() => expect(drawn(result.current)).toContain("  plan.md"));
    act(() => result.current.toggle("/notes/work"));

    const slow = deferred<FolderListing>();
    mockBackend({}, { "/notes/work": slow.promise });
    act(() => result.current.toggle("/notes/work"));
    expect(drawn(result.current)).toContain("  plan.md");

    await act(async () => slow.resolve({ ...WORK, files: [] }));
    expect(drawn(result.current)).toContain("  (No markdown files)");
  });

  it("lists several folders at once, each with its own answer", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({}, { "/notes/drafts": slow.promise });
    const { result } = await renderAnchored();

    act(() => result.current.toggle("/notes/drafts"));
    act(() => result.current.toggle("/notes/work"));
    await soon(() => expect(drawn(result.current)).toContain("  plan.md"));
    expect(drawn(result.current)).toContain("  (Loading…)");

    // The answer the later request overtook still lands: it is another folder's
    await act(async () => slow.resolve(DRAFTS));
    expect(drawn(result.current)).toEqual([
      "▾ drafts",
      "  ▸ old",
      "  idea.md",
      "▾ work",
      "  plan.md",
      "current.md",
    ]);
  });

  it("shows why a folder couldn't be listed, under it, and keeps the rest", async () => {
    mockBackend({}, { "/notes/drafts": new Error("Failed to read directory: denied") });
    const { result } = await renderAnchored();

    act(() => result.current.toggle("/notes/drafts"));

    await soon(() =>
      expect(drawn(result.current)).toEqual([
        "▾ drafts",
        "  (Failed to read directory: denied)",
        "▸ work",
        "current.md",
      ])
    );
    expect(result.current.error).toBeNull();
    // It isn't asked again until it is opened again
    expect(listed()).toEqual(["/notes/drafts"]);
  });

  it("waits for a listing on its way when the folder is opened again", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({}, { "/notes/work": slow.promise });
    const { result } = await renderAnchored();
    act(() => result.current.toggle("/notes/work"));
    act(() => result.current.toggle("/notes/work"));

    act(() => result.current.toggle("/notes/work"));
    expect(listed()).toEqual(["/notes/work"]);

    await act(async () => slow.resolve(WORK));
    expect(drawn(result.current)).toContain("  plan.md");
    expect(listed()).toEqual(["/notes/work"]);
  });

  describe("when the document changes", () => {
    it("stays put for one beneath the root, and opens the way to it", async () => {
      const { result, rerender } = await renderAnchored();
      const before = result.current.reveals;

      rerender({ doc: "/notes/drafts/old/first.md", active: true });

      await soon(() =>
        expect(drawn(result.current)).toEqual([
          "▾ drafts",
          "  ▾ old",
          "    first.md",
          "  idea.md",
          "▸ work",
          "current.md",
        ])
      );
      expect(result.current.root).toBe("/notes");
      expect(result.current.reveals).toBe(before + 1);
      // The document's own folder came with its listing; only the one between is asked for
      expect(listed()).toEqual(["/notes/drafts"]);
    });

    it("moves to one outside the root, and back with the folders as they were", async () => {
      const { result, rerender } = await renderAnchored();
      act(() => result.current.toggle("/notes/work"));
      await soon(() => expect(drawn(result.current)).toContain("  plan.md"));

      rerender({ doc: "/other/else.md", active: true });
      await soon(() => expect(result.current.root).toBe("/other"));
      expect(drawn(result.current)).toEqual(["else.md"]);

      rerender({ doc: DOC, active: true });
      await soon(() => expect(result.current.root).toBe("/notes"));
      expect(drawn(result.current)).toEqual(["▸ drafts", "▾ work", "  plan.md", "current.md"]);
    });

    // Nothing else would list it: it didn't open by a press, and wasn't in view
    it("lists a folder it opens from what the tree held of it", async () => {
      const { result, rerender } = await renderAnchored();
      act(() => result.current.toggle("/notes/work"));
      await soon(() => expect(drawn(result.current)).toContain("  plan.md"));
      act(() => result.current.toggle("/notes/work"));
      invoke.mockClear();

      mockBackend({}, { "/notes/work": { ...WORK, files: [...WORK.files, WORK.files[0]] } });
      rerender({ doc: "/notes/work/plan.md", active: true });

      await soon(() => expect(listed()).toEqual(["/notes/work"]));
      expect(invoke).not.toHaveBeenCalledWith("list_document_folder", expect.anything());
      await act(async () => {});
    });

    // A file opened from the tree: its folder is already there
    it("asks for nothing when the tree holds the document's folder", async () => {
      const { result, rerender } = await renderAnchored();
      act(() => result.current.toggle("/notes/work"));
      await soon(() => expect(drawn(result.current)).toContain("  plan.md"));
      invoke.mockClear();
      const before = result.current.reveals;

      rerender({ doc: "/notes/work/plan.md", active: true });

      expect(invoke).not.toHaveBeenCalled();
      expect(result.current.root).toBe("/notes");
      expect(result.current.reveals).toBe(before + 1);
    });

    it("keeps the tree up until the new document's folder lists", async () => {
      const slow = deferred<FolderListing>();
      mockBackend({ "/other/else.md": slow.promise });
      const { result, rerender } = await renderAnchored();

      rerender({ doc: "/other/else.md", active: true });
      expect(result.current.root).toBe("/notes");

      await act(async () => slow.resolve(OTHER));
      expect(result.current.root).toBe("/other");
    });

    it("clears the tree when the new document's folder can't be listed", async () => {
      mockBackend({ "s3://bucket/a/plan.md": new Error("AccessDenied") });
      const { result, rerender } = await renderAnchored();

      rerender({ doc: "s3://bucket/a/plan.md", active: true });

      await soon(() => expect(result.current.error).toBe("AccessDenied"));
      expect(result.current.root).toBeNull();
      expect(result.current.rows).toEqual([]);
    });

    it("places the tree by the latest document, whichever answer comes last", async () => {
      const slow = deferred<FolderListing>();
      mockBackend({ "/other/else.md": slow.promise });
      const { result, rerender } = await renderAnchored();

      rerender({ doc: "/other/else.md", active: true });
      rerender({ doc: "/notes/drafts/idea.md", active: true });
      await soon(() => expect(drawn(result.current)).toContain("  idea.md"));

      await act(async () => slow.resolve(OTHER));
      expect(result.current.root).toBe("/notes");
    });
  });

  it("moves the root up, with the old root open beneath it", async () => {
    const { result } = await renderAnchored();

    act(() => result.current.up());

    await soon(() =>
      expect(drawn(result.current)).toEqual([
        "▾ notes",
        "  ▸ drafts",
        "  ▸ work",
        "  current.md",
        "▸ other",
      ])
    );
    expect(result.current.root).toBe("/");
    expect(result.current.rootName).toBe("/");
    expect(result.current.canGoUp).toBe(false);
    expect(listed()).toEqual(["/"]);
  });

  it("keeps the tree up while the folder above lists", async () => {
    const slow = deferred<FolderListing>();
    mockBackend({}, { "/": slow.promise });
    const { result } = await renderAnchored();

    act(() => result.current.up());
    expect(result.current.root).toBe("/notes");
    expect(drawn(result.current)).toEqual(["▸ drafts", "▸ work", "current.md"]);

    await act(async () => slow.resolve(DISK));
    expect(result.current.root).toBe("/");
    expect(drawn(result.current)).toContain("  current.md");
  });

  // An S3 policy may allow listing a prefix and not the bucket's root
  it("stays put and says why when the folder above can't be listed", async () => {
    mockBackend({}, { "/": new Error("AccessDenied") });
    const { result } = await renderAnchored();

    act(() => result.current.up());

    await soon(() => expect(result.current.error).toBe("AccessDenied"));
    expect(result.current.root).toBe("/notes");
    expect(result.current.canGoUp).toBe(true);
    expect(drawn(result.current)).toEqual(["▸ drafts", "▸ work", "current.md"]);

    // Trying again asks again
    mockBackend();
    act(() => result.current.up());
    await soon(() => expect(result.current.root).toBe("/"));
    expect(result.current.error).toBeNull();
    expect(listed()).toEqual(["/", "/"]);
  });

  it("reveals the document under a root that moved away from it", async () => {
    const { result } = await renderAnchored();
    act(() => result.current.up());
    await soon(() => expect(drawn(result.current)).toContain("▾ notes"));
    act(() => result.current.toggle("/notes"));
    expect(drawn(result.current)).toEqual(["▸ notes", "▸ other"]);
    const before = result.current.reveals;

    act(() => result.current.reveal());

    expect(result.current.root).toBe("/");
    expect(result.current.reveals).toBe(before + 1);
    expect(drawn(result.current)).toContain("  current.md");
  });

  it("takes no answer as nothing listed", async () => {
    invoke.mockResolvedValue(null);
    const { result } = renderTree();
    await soon(() => expect(invoke).toHaveBeenCalled());
    await act(async () => {});

    expect(result.current.root).toBeNull();
    expect(result.current.error).toBeNull();
  });

  describe("while Files is closed", () => {
    it("lists nothing, and starts when Files opens", async () => {
      const { result, rerender } = renderTree(DOC, false);
      await act(async () => {});
      expect(invoke).not.toHaveBeenCalled();

      rerender({ doc: DOC, active: true });

      await soon(() => expect(result.current.root).toBe("/notes"));
    });

    it("keeps the root and the open folders, and catches up when Files opens again", async () => {
      const { result, rerender } = await renderAnchored();
      act(() => result.current.up());
      act(() => result.current.toggle("/notes/work"));
      await soon(() => expect(drawn(result.current)).toContain("    plan.md"));

      rerender({ doc: DOC, active: false });
      invoke.mockClear();
      focus();
      expect(invoke).not.toHaveBeenCalled();
      expect(result.current.root).toBe("/");

      mockBackend({}, { "/notes/work": { ...WORK, files: [] } });
      rerender({ doc: DOC, active: true });

      await soon(() => expect(drawn(result.current)).toContain("    (No markdown files)"));
      expect(result.current.root).toBe("/");
      // Each local folder in view once, the document's among them
      expect(listed().sort()).toEqual(["/", "/notes", "/notes/work"]);
      expect(invoke).not.toHaveBeenCalledWith("list_document_folder", expect.anything());
    });

    it("asks S3 for nothing when Files opens again", async () => {
      const team = folderListing("s3://bucket/team/", { files: ["plan.md"] });
      mockBackend({ "s3://bucket/team/plan.md": team }, { "s3://bucket/team/": team });
      const { result, rerender } = await renderAnchored("s3://bucket/team/plan.md");
      const before = result.current.reveals;

      rerender({ doc: "s3://bucket/team/plan.md", active: false });
      invoke.mockClear();
      rerender({ doc: "s3://bucket/team/plan.md", active: true });
      await act(async () => {});

      expect(invoke).not.toHaveBeenCalled();
      // The tree still moves to show the document as Files opens
      expect(result.current.reveals).toBe(before + 1);
    });

    it("follows a document opened meanwhile once Files opens", async () => {
      const { result, rerender } = await renderAnchored();

      rerender({ doc: "/other/else.md", active: false });
      await act(async () => {});
      expect(result.current.root).toBe("/notes");

      rerender({ doc: "/other/else.md", active: true });
      await soon(() => expect(result.current.root).toBe("/other"));
    });
  });

  describe("when the window regains focus", () => {
    it("lists the local folders in view again", async () => {
      const { result } = await renderAnchored();
      act(() => result.current.toggle("/notes/work"));
      await soon(() => expect(drawn(result.current)).toContain("  plan.md"));
      invoke.mockClear();

      mockBackend({}, { "/notes/work": { ...WORK, files: [] } });
      focus();

      await soon(() => expect(drawn(result.current)).toContain("  (No markdown files)"));
      // Not the closed folder, and not the document's folder a second way
      expect(listed().sort()).toEqual(["/notes", "/notes/work"]);
      expect(invoke).not.toHaveBeenCalledWith("list_document_folder", expect.anything());
    });

    it("keeps what a folder held when the listing fails, and says why", async () => {
      const { result } = await renderAnchored();

      mockBackend({}, { "/notes": new Error("gone") });
      focus();

      await soon(() => expect(drawn(result.current)).toContain("(gone)"));
      expect(drawn(result.current)).toContain("current.md");
    });

    // Each S3 listing costs requests: one per 1000 keys, up to ten
    it("leaves S3 folders alone, which Refresh lists", async () => {
      const team = folderListing("s3://bucket/team/", { folders: ["q3"], files: ["plan.md"] });
      const q3 = folderListing("s3://bucket/team/q3/", { files: ["goals.md"] });
      mockBackend(
        { "s3://bucket/team/plan.md": team },
        { "s3://bucket/team/": team, "s3://bucket/team/q3/": q3 }
      );
      const { result } = await renderAnchored("s3://bucket/team/plan.md");
      act(() => result.current.toggle("s3://bucket/team/q3/"));
      await soon(() => expect(drawn(result.current)).toContain("  goals.md"));
      invoke.mockClear();

      focus();
      expect(invoke).not.toHaveBeenCalled();

      await act(async () => result.current.refresh());
      expect(listed().sort()).toEqual(["s3://bucket/team/", "s3://bucket/team/q3/"]);
    });

    it("asks for the document's folder again when nothing is listed", async () => {
      mockBackend({ [DOC]: new Error("expired") });
      const { result } = renderTree();
      await soon(() => expect(result.current.error).toBe("expired"));

      mockBackend();
      focus();

      await soon(() => expect(result.current.root).toBe("/notes"));
      expect(result.current.error).toBeNull();
    });

    it("leaves a request that is running alone", async () => {
      const slow = deferred<FolderListing>();
      mockBackend({}, { "/notes/work": slow.promise });
      const { result } = await renderAnchored();
      act(() => result.current.toggle("/notes/work"));

      focus();
      expect(listed().filter((location) => location === "/notes/work")).toHaveLength(1);

      await act(async () => slow.resolve(WORK));
      expect(drawn(result.current)).toContain("  plan.md");
    });
  });
});
