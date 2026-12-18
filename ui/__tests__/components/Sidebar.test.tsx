import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { answer, folderListing } from "../mocks/folder";
import { invoke, listen, fireListeners, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { Sidebar } from "../../components/Sidebar";
import { useFileTree } from "../../hooks/useFileTree";
import type { FolderListing } from "../../types/folder";

const NOTES = folderListing("/notes", {
  folders: ["drafts"],
  files: ["alpha.md", "current.md"],
});
const DRAFTS = folderListing("/notes/drafts", { files: ["idea.md"] });
const ROOT = folderListing("/", { folders: ["notes"] });

const FOLDERS: Record<string, FolderListing | Error> = {
  "/": ROOT,
  "/notes": NOTES,
  "/notes/drafts": DRAFTS,
};

/**
 * Answer the panel's commands. The open document sits in `docFolder`;
 * `folders` answers a folder's listing by location.
 */
function mockCommands({
  docFolder = NOTES as FolderListing | Error,
  folders = FOLDERS,
  recentFiles = [] as string[],
} = {}) {
  invoke.mockImplementation((cmd: unknown, args?: Record<string, unknown>) => {
    if (cmd === "list_document_folder") return answer(docFolder);
    if (cmd === "list_folder") return answer(folders[args?.location as string] ?? null);
    if (cmd === "get_recent_files") return Promise.resolve(recentFiles);
    return Promise.resolve(null);
  });
}

type FilesProps = Omit<React.ComponentProps<typeof Sidebar>, "tree">;

/** The panel with its tree, as App holds the two. */
function Files(props: FilesProps) {
  return <Sidebar {...props} tree={useFileTree(props.currentPath, true)} />;
}

function renderSidebar(overrides: Partial<FilesProps> = {}) {
  return render(<Files currentPath="/notes/current.md" onFileSelect={vi.fn()} {...overrides} />);
}

/** A row of the tree, once it shows. */
const row = (name: string) => screen.findByRole("treeitem", { name });

describe("Sidebar", () => {
  beforeEach(resetTauriMocks);

  it("lists the folder's files with the open file marked", async () => {
    mockCommands();
    renderSidebar();

    const current = await row("current.md");
    const sibling = await row("alpha.md");

    // The tree is named by its heading, the root folder
    expect(screen.getByRole("tree", { name: "notes" })).not.toBeNull();
    expect(current.className).toContain("active");
    expect(current.getAttribute("aria-current")).toBe("true");
    expect(sibling.className).not.toContain("active");
    expect(sibling.hasAttribute("aria-current")).toBe(false);
  });

  it("hides the tree when no file is open", async () => {
    mockCommands({ recentFiles: ["/notes/old.md"] });
    renderSidebar({ currentPath: null });

    await screen.findByRole("button", { name: "old.md" });

    expect(invoke).not.toHaveBeenCalledWith("list_document_folder", expect.anything());
    expect(screen.queryByRole("tree")).toBeNull();
  });

  it("calls onFileSelect with the clicked file's path", async () => {
    mockCommands();
    const onFileSelect = vi.fn();
    renderSidebar({ onFileSelect });

    await userEvent.click(await row("alpha.md"));

    expect(onFileSelect).toHaveBeenCalledWith("/notes/alpha.md");
  });

  it("shows recents without the current file and selects on click", async () => {
    mockCommands({ recentFiles: ["/notes/current.md", "/elsewhere/history.md"] });
    const onFileSelect = vi.fn();
    renderSidebar({ onFileSelect });

    const recent = await screen.findByRole("button", { name: "history.md" });
    // current.md is in the tree, and not repeated under Recent
    expect(await row("current.md")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "current.md" })).toBeNull();

    await userEvent.click(recent);
    expect(onFileSelect).toHaveBeenCalledWith("/elsewhere/history.md");
  });

  it("shows an empty state when there are no recents", async () => {
    mockCommands({ recentFiles: [] });
    renderSidebar();

    expect(await screen.findByText("No recent files")).not.toBeNull();
  });

  it("updates recents from the recents-changed payload", async () => {
    mockCommands({ recentFiles: [] });
    renderSidebar({ currentPath: null });
    await screen.findByText("No recent files");

    await act(async () => {
      await fireListeners("recents-changed", ["/notes/new.md"]);
    });

    expect(await screen.findByRole("button", { name: "new.md" })).not.toBeNull();
  });

  it("tolerates null command results (a bare mock)", async () => {
    invoke.mockResolvedValue(null);
    renderSidebar();

    expect(await screen.findByText("No recent files")).not.toBeNull();
    // Named from the document's path until the folder lists
    expect(screen.getByRole("heading", { name: "notes" })).not.toBeNull();
    expect(screen.queryByRole("treeitem")).toBeNull();
  });

  describe("the tree of folders (#185)", () => {
    const UP = "Show the folder above";
    const REVEAL = "Show the open file";

    it("opens a sub-folder in place and closes it, leaving the document alone", async () => {
      mockCommands();
      const onFileSelect = vi.fn();
      renderSidebar({ onFileSelect });
      const drafts = await row("drafts");
      expect(drafts.getAttribute("aria-expanded")).toBe("false");
      expect(drafts.getAttribute("aria-level")).toBe("1");

      await userEvent.click(drafts);

      expect(invoke).toHaveBeenLastCalledWith("list_folder", { location: "/notes/drafts" });
      expect((await row("idea.md")).getAttribute("aria-level")).toBe("2");
      expect(drafts.getAttribute("aria-expanded")).toBe("true");
      // The folder it sits in still shows around it, under the same root
      expect(screen.getByRole("treeitem", { name: "alpha.md" })).not.toBeNull();
      expect(screen.getByRole("heading", { name: "notes" }).title).toBe("/notes");

      await userEvent.click(drafts);

      expect(screen.queryByRole("treeitem", { name: "idea.md" })).toBeNull();
      expect(onFileSelect).not.toHaveBeenCalled();
    });

    it("opens a file from a folder opened in the tree", async () => {
      mockCommands();
      const onFileSelect = vi.fn();
      renderSidebar({ onFileSelect });
      await userEvent.click(await row("drafts"));

      await userEvent.click(await row("idea.md"));

      expect(onFileSelect).toHaveBeenCalledWith("/notes/drafts/idea.md");
    });

    it("presses a row on Enter and on Space", async () => {
      mockCommands();
      const onFileSelect = vi.fn();
      renderSidebar({ onFileSelect });

      (await row("drafts")).focus();
      await userEvent.keyboard(" ");
      (await row("idea.md")).focus();
      await userEvent.keyboard("{Enter}");

      expect(onFileSelect).toHaveBeenCalledWith("/notes/drafts/idea.md");
    });

    it("moves the root up, as far as there is a folder above", async () => {
      mockCommands();
      renderSidebar();
      await row("current.md");

      await userEvent.click(screen.getByRole("button", { name: UP }));

      // The old root is a folder of the new one, still open
      expect((await row("notes")).getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("treeitem", { name: "current.md" }).className).toContain("active");
      expect(screen.getByRole("heading", { name: "/" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: UP })).toBeNull();
    });

    // An S3 policy may allow listing a prefix and not the bucket's root
    it("keeps the tree and says why when the folder above can't be listed", async () => {
      mockCommands({ folders: { ...FOLDERS, "/": new Error("AccessDenied") } });
      renderSidebar();
      await row("current.md");

      await userEvent.click(screen.getByRole("button", { name: UP }));

      expect((await screen.findByRole("alert")).textContent).toBe("AccessDenied");
      expect(screen.getByRole("heading", { name: "notes" })).not.toBeNull();
      expect(screen.getByRole("treeitem", { name: "current.md" })).not.toBeNull();
      expect(screen.getByRole("button", { name: UP })).not.toBeNull();
    });

    it("shows the open file again after its folder was closed", async () => {
      mockCommands();
      renderSidebar();
      await row("current.md");
      await userEvent.click(screen.getByRole("button", { name: UP }));
      await userEvent.click(await row("notes"));
      expect(screen.queryByRole("treeitem", { name: "current.md" })).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: REVEAL }));

      expect((await row("current.md")).className).toContain("active");
      expect(screen.getByRole("heading", { name: "/" })).not.toBeNull();
    });

    it("stays put for a document beneath the root, opening the way to it", async () => {
      mockCommands();
      const { rerender } = renderSidebar();
      await row("current.md");

      mockCommands({ docFolder: DRAFTS });
      rerender(<Files currentPath="/notes/drafts/idea.md" onFileSelect={vi.fn()} />);

      expect((await row("idea.md")).className).toContain("active");
      expect(screen.getByRole("treeitem", { name: "drafts" }).getAttribute("aria-expanded")).toBe(
        "true"
      );
      expect(screen.getByRole("heading", { name: "notes" })).not.toBeNull();
      expect(screen.getByRole("treeitem", { name: "current.md" }).className).not.toContain(
        "active"
      );
    });

    it("lists the folders in view again on Refresh", async () => {
      mockCommands();
      renderSidebar();
      await row("current.md");

      mockCommands({ folders: { "/notes": { ...NOTES, files: [NOTES.files[1]] } } });
      await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

      await waitFor(() => expect(screen.queryByRole("treeitem", { name: "alpha.md" })).toBeNull());
      expect(screen.getByRole("treeitem", { name: "current.md" })).not.toBeNull();
    });

    it("says why a folder can't be listed, under it, and keeps the rest", async () => {
      mockCommands({ folders: { "/notes/drafts": new Error("Failed to read directory: denied") } });
      renderSidebar();

      await userEvent.click(await row("drafts"));

      const why = await row("Failed to read directory: denied");
      expect(why.className).toBe("tree-note error");
      expect(why.getAttribute("aria-level")).toBe("2");
      expect(screen.getByRole("treeitem", { name: "alpha.md" })).not.toBeNull();
      expect(screen.getByRole("heading", { name: "notes" })).not.toBeNull();
    });

    // An S3 policy may allow reading an object and not listing beside it.
    it("names the folder from the document when its own can't be listed", async () => {
      mockCommands({ docFolder: new Error("AccessDenied") });
      renderSidebar({ currentPath: "s3://bucket/team/plan.md" });

      expect((await screen.findByRole("alert")).textContent).toBe("AccessDenied");
      expect(screen.getByRole("heading", { name: "team" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: UP })).toBeNull();
      expect(screen.queryByRole("button", { name: REVEAL })).toBeNull();
    });

    it("says when a folder is empty, or its listing cut short", async () => {
      const empty = { ...DRAFTS, files: [] };
      mockCommands({
        docFolder: { ...NOTES, truncated: true },
        folders: { "/notes/drafts": empty },
      });
      renderSidebar();

      expect(await screen.findByText("Showing only the first entries")).not.toBeNull();

      await userEvent.click(screen.getByRole("treeitem", { name: "drafts" }));
      expect(await screen.findByText("No markdown files")).not.toBeNull();
    });
  });

  describe("floating over the text (#164)", () => {
    it("is marked floating only with onDismiss", async () => {
      mockCommands();
      const { rerender } = renderSidebar();
      const files = screen.getByRole("complementary", { name: "Files" });
      expect(files.className).toBe("sidebar");

      rerender(
        <Files currentPath="/notes/current.md" onFileSelect={vi.fn()} onDismiss={vi.fn()} />
      );
      expect(files.className).toBe("sidebar floating");
      await row("alpha.md");
    });

    /** Elements a test adds beside the panel, removed after it. */
    let extra: HTMLElement | null = null;
    afterEach(() => {
      extra?.remove();
      extra = null;
    });
    function addToPage<T extends HTMLElement>(el: T): T {
      extra = el;
      document.body.append(el);
      return el;
    }

    /** Files floating, once its folder has listed; returns its onDismiss. */
    async function renderFloating() {
      mockCommands();
      const onDismiss = vi.fn();
      renderSidebar({ onDismiss });
      await row("alpha.md");
      return onDismiss;
    }

    it("closes on Escape, marking it handled, and on a press elsewhere", async () => {
      const onDismiss = await renderFloating();

      fireEvent.pointerDown(screen.getByRole("treeitem", { name: "alpha.md" }));
      expect(onDismiss).not.toHaveBeenCalled();

      expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
      expect(onDismiss).toHaveBeenCalledOnce();

      fireEvent.pointerDown(document.body);
      expect(onDismiss).toHaveBeenCalledTimes(2);
    });

    it("leaves a press on the Files button to the button", async () => {
      const button = addToPage(document.createElement("button"));
      button.className = "panel-toggle left";
      const onDismiss = await renderFloating();

      fireEvent.pointerDown(button);

      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("leaves an Escape something else handled", async () => {
      const onDismiss = await renderFloating();
      const input = addToPage(document.createElement("input"));
      input.addEventListener("keydown", (e) => e.preventDefault());

      fireEvent.keyDown(input, { key: "Escape" });

      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("leaves Escape alone while docked", async () => {
      mockCommands();
      renderSidebar();
      await row("alpha.md");

      expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    });
  });
});
