// @vitest-environment node
import { describe, it, expect } from "vitest";
import { folderListing } from "../mocks/folder";
import { DISK, DRAFTS, NOTES, OLD, OTHER, WORK, drawRows } from "../mocks/tree";
import {
  EMPTY_TREE,
  folderHolding,
  foldersInView,
  foldersToList,
  placeFolder,
  treeReducer,
  visibleRows,
  type TreeAction,
  type TreeState,
} from "../../files/tree";

/** The tree after these actions, from nothing. */
function after(...actions: TreeAction[]): TreeState {
  return actions.reduce(treeReducer, EMPTY_TREE);
}

const drawn = (state: TreeState) => drawRows(visibleRows(state));

describe("placeFolder", () => {
  it("roots the tree at the folder when there is no root", () => {
    expect(placeFolder(null, DRAFTS)).toEqual({ root: "/notes/drafts", expand: [] });
  });

  it("keeps a root that is the folder", () => {
    expect(placeFolder("/notes", NOTES)).toEqual({ root: "/notes", expand: [] });
  });

  it("keeps a root above the folder, and opens the folders between", () => {
    expect(placeFolder("/notes", OLD)).toEqual({
      root: "/notes",
      expand: ["/notes/drafts/old", "/notes/drafts"],
    });
  });

  it("moves the root to a folder outside it", () => {
    expect(placeFolder("/notes", OTHER)).toEqual({ root: "/other", expand: [] });
    // A folder above the root is outside it too
    expect(placeFolder("/notes/drafts", NOTES)).toEqual({ root: "/notes", expand: [] });
  });

  it("tells S3 folders apart by their own ancestors", () => {
    const team = folderListing("s3://bucket/team/", { files: ["plan.md"] });
    const deep = folderListing("s3://bucket/team/q3/", { files: ["goals.md"] });
    expect(placeFolder("s3://bucket/team/", deep)).toEqual({
      root: "s3://bucket/team/",
      expand: ["s3://bucket/team/q3/"],
    });
    expect(placeFolder("/notes", team)).toEqual({ root: "s3://bucket/team/", expand: [] });
  });
});

describe("treeReducer", () => {
  it("starts at the document's folder", () => {
    const tree = after({ type: "anchored", listing: NOTES });

    expect(tree.root).toBe("/notes");
    expect(tree.docFolder).toBe("/notes");
    expect(tree.reveals).toBe(1);
    expect(drawn(tree)).toEqual(["▸ drafts", "▸ work", "current.md"]);
  });

  it("stays put for a document beneath the root, and opens the way to it", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "listed", location: "/notes/drafts", listing: DRAFTS },
      { type: "anchored", listing: OLD }
    );

    expect(tree.root).toBe("/notes");
    expect(tree.reveals).toBe(2);
    expect(drawn(tree)).toEqual([
      "▾ drafts",
      "  ▾ old",
      "    first.md",
      "  idea.md",
      "▸ work",
      "current.md",
    ]);
  });

  it("moves to a document outside the root, and remembers what was open", () => {
    const opened = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/drafts" },
      { type: "listed", location: "/notes/drafts", listing: DRAFTS }
    );

    const elsewhere = treeReducer(opened, { type: "anchored", listing: OTHER });
    expect(elsewhere.root).toBe("/other");
    expect(drawn(elsewhere)).toEqual(["else.md"]);

    const back = treeReducer(elsewhere, { type: "anchored", listing: NOTES });
    expect(drawn(back)).toEqual(["▾ drafts", "  ▸ old", "  idea.md", "▸ work", "current.md"]);
  });

  it("clears the tree when the document's folder can't be listed", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "unanchored", error: "AccessDenied" }
    );

    expect(tree.root).toBeNull();
    expect(tree.docFolder).toBeNull();
    expect(tree.folders.size).toBe(0);
    expect(tree.error).toBe("AccessDenied");
    expect(visibleRows(tree)).toEqual([]);

    // The next document that lists clears the error
    expect(treeReducer(tree, { type: "anchored", listing: OTHER }).error).toBeNull();
  });

  it("opens a folder and closes it", () => {
    const open = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" }
    );
    expect(open.expanded.has("/notes/work")).toBe(true);
    expect(treeReducer(open, { type: "toggle", location: "/notes/work" }).expanded.size).toBe(0);
  });

  describe("moving the root up", () => {
    it("waits for the folder above to list, then has the old root open beneath it", () => {
      const asked = after({ type: "anchored", listing: NOTES }, { type: "up" });

      // Nothing to show under the folder above yet, so the root stays
      expect(asked.root).toBe("/notes");
      expect(asked.rising).toBe("/");
      expect(foldersToList(asked)).toEqual(["/"]);
      expect(drawn(asked)).toEqual(["▸ drafts", "▸ work", "current.md"]);

      const up = treeReducer(asked, { type: "listed", location: "/", listing: DISK });
      expect(up.root).toBe("/");
      expect(up.rising).toBeNull();
      expect(drawn(up)).toEqual(["▾ notes", "  ▸ drafts", "  ▸ work", "  current.md", "▸ other"]);
    });

    it("moves at once to a folder that listed before, and lists it again", () => {
      const below = after(
        { type: "anchored", listing: NOTES },
        { type: "anchored", listing: OTHER },
        { type: "anchored", listing: DRAFTS }
      );
      expect(below.root).toBe("/notes/drafts");

      const up = treeReducer(below, { type: "up" });

      expect(up.root).toBe("/notes");
      expect(up.rising).toBeNull();
      expect(drawn(up)).toEqual(["▾ drafts", "  ▸ old", "  idea.md", "▸ work", "current.md"]);
      expect(foldersToList(up)).toEqual(["/notes"]);
    });

    // An S3 policy may allow listing a prefix and not the bucket's root
    it("stays put and says why when the folder above can't be listed", () => {
      const failed = after(
        { type: "anchored", listing: NOTES },
        { type: "up" },
        { type: "listing", location: "/" },
        { type: "failed", location: "/", error: "AccessDenied" }
      );

      expect(failed.root).toBe("/notes");
      expect(failed.rising).toBeNull();
      expect(failed.error).toBe("AccessDenied");
      expect(drawn(failed)).toEqual(["▸ drafts", "▸ work", "current.md"]);
      expect(foldersToList(failed)).toEqual([]);

      // Trying again asks again, and clears the error
      const again = treeReducer(failed, { type: "up" });
      expect(again.error).toBeNull();
      expect(foldersToList(again)).toEqual(["/"]);
    });

    it("drops the move when the root has moved elsewhere meanwhile", () => {
      const moved = after(
        { type: "anchored", listing: NOTES },
        { type: "up" },
        { type: "anchored", listing: OTHER },
        { type: "listed", location: "/", listing: DISK }
      );

      expect(moved.root).toBe("/other");
      expect(moved.rising).toBeNull();
    });

    it("has nowhere to go from the top", () => {
      const top = after({ type: "anchored", listing: DISK });
      expect(treeReducer(top, { type: "up" })).toBe(top);
      expect(treeReducer(EMPTY_TREE, { type: "up" })).toBe(EMPTY_TREE);
    });
  });

  describe("placing the tree from a listing it already holds", () => {
    const held = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" },
      { type: "listed", location: "/notes/work", listing: WORK }
    );

    it("asks for nothing when the document's folder is open in view", () => {
      const placed = treeReducer(held, { type: "held", listing: WORK });

      expect(placed.docFolder).toBe("/notes/work");
      expect(placed.reveals).toBe(held.reveals + 1);
      expect(foldersToList(placed)).toEqual([]);
    });

    // It may have changed since it listed, and nothing else would list it
    it("lists a folder it opens again", () => {
      const closed = treeReducer(held, { type: "toggle", location: "/notes/work" });

      const placed = treeReducer(closed, { type: "held", listing: WORK });

      expect(drawn(placed)).toEqual(["▸ drafts", "▾ work", "  plan.md", "current.md"]);
      expect(foldersToList(placed)).toEqual(["/notes/work"]);
    });

    it("lists a root it moves back to again", () => {
      const away = treeReducer(held, { type: "anchored", listing: OTHER });

      const back = treeReducer(away, { type: "held", listing: NOTES });

      expect(back.root).toBe("/notes");
      expect(foldersToList(back)).toEqual(["/notes"]);
    });

    it("has a fresh listing of the document's folder listed no second time", () => {
      const away = treeReducer(held, { type: "anchored", listing: OTHER });

      const back = treeReducer(away, { type: "anchored", listing: NOTES });

      expect(foldersToList(back)).toEqual([]);
    });
  });

  it("reveals the document: opening the way down, or moving the root back", () => {
    const closed = after(
      { type: "anchored", listing: NOTES },
      { type: "listed", location: "/notes/drafts", listing: DRAFTS },
      { type: "anchored", listing: DRAFTS },
      { type: "toggle", location: "/notes/drafts" }
    );
    expect(drawn(closed)).toEqual(["▸ drafts", "▸ work", "current.md"]);

    const revealed = treeReducer(closed, { type: "reveal" });
    expect(revealed.reveals).toBe(closed.reveals + 1);
    expect(drawn(revealed)).toEqual(["▾ drafts", "  ▸ old", "  idea.md", "▸ work", "current.md"]);

    // Nothing to reveal without a document's folder
    expect(treeReducer(EMPTY_TREE, { type: "reveal" })).toBe(EMPTY_TREE);
  });

  it("keeps what a folder held while it lists again, and when that fails", () => {
    const listing = after(
      { type: "anchored", listing: NOTES },
      { type: "listing", location: "/notes" }
    );
    expect(listing.folders.get("/notes")).toMatchObject({ listing: NOTES, loading: true });

    const failed = treeReducer(listing, { type: "failed", location: "/notes", error: "gone" });
    expect(failed.folders.get("/notes")).toMatchObject({
      listing: NOTES,
      loading: false,
      error: "gone",
    });
    expect(drawn(failed)).toEqual(["▸ drafts", "▸ work", "current.md", "(gone)"]);

    // The next listing that works clears the error
    const again = treeReducer(failed, { type: "listed", location: "/notes", listing: NOTES });
    expect(again.folders.get("/notes")?.error).toBeNull();
  });
});

describe("foldersInView", () => {
  it("is empty without a root", () => {
    expect(foldersInView(EMPTY_TREE)).toEqual([]);
  });

  it("holds the root and the open folders reached through open folders", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/drafts" },
      { type: "listed", location: "/notes/drafts", listing: DRAFTS },
      { type: "toggle", location: "/notes/drafts/old" }
    );
    expect(foldersInView(tree)).toEqual(["/notes", "/notes/drafts", "/notes/drafts/old"]);

    // Closing the folder above takes the one beneath out of view, still open
    const closed = treeReducer(tree, { type: "toggle", location: "/notes/drafts" });
    expect(closed.expanded.has("/notes/drafts/old")).toBe(true);
    expect(foldersInView(closed)).toEqual(["/notes"]);
  });

  it("names the way down to the document before those folders have listed", () => {
    const tree = after({ type: "anchored", listing: NOTES }, { type: "anchored", listing: OLD });

    expect(tree.folders.has("/notes/drafts")).toBe(false);
    expect(foldersInView(tree)).toEqual(["/notes", "/notes/drafts", "/notes/drafts/old"]);
  });

  it("stops at a folder closed on the way down", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "anchored", listing: OLD },
      { type: "toggle", location: "/notes/drafts" }
    );
    expect(foldersInView(tree)).toEqual(["/notes"]);
  });
});

describe("foldersToList", () => {
  const TEAM = folderListing("s3://bucket/team/", { folders: ["q3"], files: ["plan.md"] });
  const Q3 = folderListing("s3://bucket/team/q3/", { files: ["goals.md"] });

  it("names a folder in view that hasn't been asked for, once", () => {
    const opened = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" }
    );
    expect(foldersToList(opened)).toEqual(["/notes/work"]);

    const asked = treeReducer(opened, { type: "listing", location: "/notes/work" });
    expect(foldersToList(asked)).toEqual([]);
    const listed = treeReducer(asked, { type: "listed", location: "/notes/work", listing: WORK });
    expect(foldersToList(listed)).toEqual([]);
  });

  it("names a folder again each time it opens, but not one that only failed", () => {
    const failed = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" },
      { type: "listing", location: "/notes/work" },
      { type: "failed", location: "/notes/work", error: "denied" }
    );
    expect(foldersToList(failed)).toEqual([]);

    const reopened = [
      { type: "toggle", location: "/notes/work" } as const,
      { type: "toggle", location: "/notes/work" } as const,
    ].reduce(treeReducer, failed);
    expect(foldersToList(reopened)).toEqual(["/notes/work"]);
  });

  it("waits for a listing on its way rather than asking twice", () => {
    const asked = after(
      { type: "anchored", listing: NOTES },
      { type: "listing", location: "/notes" },
      { type: "stale", remote: false }
    );
    expect(foldersToList(asked)).toEqual([]);

    // Its answer is as fresh as another would be
    const listed = treeReducer(asked, { type: "listed", location: "/notes", listing: NOTES });
    expect(foldersToList(listed)).toEqual([]);
  });

  it("names the local folders in view when they may have changed, closed ones left out", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" },
      { type: "listed", location: "/notes/work", listing: WORK },
      { type: "listed", location: "/notes/drafts", listing: DRAFTS },
      { type: "stale", remote: false }
    );
    expect(foldersToList(tree)).toEqual(["/notes", "/notes/work"]);
  });

  // Each S3 listing costs requests: one per 1000 keys, up to ten
  it("leaves S3 folders alone until they are asked for", () => {
    const tree = after(
      { type: "anchored", listing: TEAM },
      { type: "toggle", location: "s3://bucket/team/q3/" },
      { type: "listed", location: "s3://bucket/team/q3/", listing: Q3 }
    );

    expect(foldersToList(treeReducer(tree, { type: "stale", remote: false }))).toEqual([]);
    expect(foldersToList(treeReducer(tree, { type: "stale", remote: true }))).toEqual([
      "s3://bucket/team/",
      "s3://bucket/team/q3/",
    ]);
  });
});

describe("folderHolding", () => {
  it("finds the listing a document is in, wherever in the tree", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "listed", location: "/notes/work", listing: WORK }
    );

    expect(folderHolding(tree, "/notes/work/plan.md")).toBe(WORK);
    expect(folderHolding(tree, "/notes/current.md")).toBe(NOTES);
    expect(folderHolding(tree, "/notes/drafts/idea.md")).toBeNull();
    expect(folderHolding(EMPTY_TREE, "/notes/current.md")).toBeNull();
  });
});

describe("visibleRows", () => {
  it("lists a folder's sub-folders, then its files, a level deeper than the folder", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" },
      { type: "listed", location: "/notes/work", listing: WORK }
    );

    expect(visibleRows(tree)).toEqual([
      {
        kind: "folder",
        key: "/notes/drafts",
        depth: 0,
        name: "drafts",
        location: "/notes/drafts",
        expanded: false,
      },
      {
        kind: "folder",
        key: "/notes/work",
        depth: 0,
        name: "work",
        location: "/notes/work",
        expanded: true,
      },
      {
        kind: "file",
        key: "/notes/work/plan.md",
        depth: 1,
        name: "plan.md",
        path: "/notes/work/plan.md",
      },
      {
        kind: "file",
        key: "/notes/current.md",
        depth: 0,
        name: "current.md",
        path: "/notes/current.md",
      },
    ]);
  });

  it("says when a folder is loading, empty, cut short, or failed", () => {
    const opened = after(
      { type: "anchored", listing: { ...NOTES, truncated: true } },
      { type: "toggle", location: "/notes/drafts" },
      { type: "toggle", location: "/notes/work" },
      { type: "listing", location: "/notes/drafts" }
    );
    expect(drawn(opened)).toEqual([
      "▾ drafts",
      "  (Loading…)",
      "▾ work",
      "  (Loading…)",
      "current.md",
      "(Showing only the first entries)",
    ]);

    const emptied = treeReducer(opened, {
      type: "listed",
      location: "/notes/drafts",
      listing: { ...DRAFTS, folders: [], files: [] },
    });
    const settled = treeReducer(emptied, {
      type: "failed",
      location: "/notes/work",
      error: "Failed to read directory: denied",
    });
    expect(drawn(settled).slice(0, 4)).toEqual([
      "▾ drafts",
      "  (No markdown files)",
      "▾ work",
      "  (Failed to read directory: denied)",
    ]);
    const failure = visibleRows(settled)[3];
    expect(failure.kind === "note" && failure.error).toBe(true);
  });

  // A backend that gives no answer (a bare test mock) is neither loading nor failed
  it("says nothing of a folder that gave no answer", () => {
    const tree = after(
      { type: "anchored", listing: NOTES },
      { type: "toggle", location: "/notes/work" },
      { type: "failed", location: "/notes/work", error: null }
    );
    expect(drawn(tree)).toEqual(["▸ drafts", "▾ work", "current.md"]);
  });
});
