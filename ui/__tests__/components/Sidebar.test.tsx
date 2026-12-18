import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { answer, folderListing } from "../mocks/folder";
import { invoke, listen, fireListeners, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { Sidebar } from "../../components/Sidebar";
import type { FolderListing } from "../../types/folder";

const NOTES = folderListing("/notes", "/", {
  folders: ["drafts"],
  files: ["alpha.md", "current.md"],
});
const DRAFTS = folderListing("/notes/drafts", "/notes", { files: ["idea.md"] });
const ROOT = folderListing("/", null, { folders: ["notes"] });

const FOLDERS: Record<string, FolderListing | Error> = {
  "/": ROOT,
  "/notes": NOTES,
  "/notes/drafts": DRAFTS,
};

/**
 * Answer the panel's commands. The open document sits in `docFolder`;
 * `folders` answers a hop by location.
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

function renderSidebar(overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  return render(<Sidebar currentPath="/notes/current.md" onFileSelect={vi.fn()} {...overrides} />);
}

describe("Sidebar", () => {
  beforeEach(resetTauriMocks);

  it("lists folder files with the current file highlighted", async () => {
    mockCommands();
    renderSidebar();

    const current = await screen.findByRole("button", { name: "current.md" });
    const sibling = await screen.findByRole("button", { name: "alpha.md" });

    expect(current.className).toContain("active");
    expect(sibling.className).not.toContain("active");
  });

  it("hides the folder section when no file is open", async () => {
    mockCommands({ recentFiles: ["/notes/old.md"] });
    renderSidebar({ currentPath: null });

    await screen.findByRole("button", { name: "old.md" });

    expect(invoke).not.toHaveBeenCalledWith("list_document_folder", expect.anything());
    expect(screen.queryByText("alpha.md")).toBeNull();
  });

  it("calls onFileSelect with the clicked file's path", async () => {
    mockCommands();
    const onFileSelect = vi.fn();
    renderSidebar({ onFileSelect });

    await userEvent.click(await screen.findByRole("button", { name: "alpha.md" }));

    expect(onFileSelect).toHaveBeenCalledWith("/notes/alpha.md");
  });

  it("shows recents without the current file and selects on click", async () => {
    mockCommands({ recentFiles: ["/notes/current.md", "/elsewhere/history.md"] });
    const onFileSelect = vi.fn();
    renderSidebar({ onFileSelect });

    const recent = await screen.findByRole("button", { name: "history.md" });
    // current.md appears once (folder section) — not repeated under Recent
    expect(screen.getAllByRole("button", { name: "current.md" })).toHaveLength(1);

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
  });

  describe("browsing folders (#183)", () => {
    const BACK = "Show the open file’s folder";

    it("goes into a sub-folder and back up, leaving the document alone", async () => {
      mockCommands();
      const onFileSelect = vi.fn();
      renderSidebar({ onFileSelect });

      await userEvent.click(await screen.findByRole("button", { name: "drafts/" }));

      expect(invoke).toHaveBeenLastCalledWith("list_folder", { location: "/notes/drafts" });
      expect(await screen.findByRole("button", { name: "idea.md" })).not.toBeNull();
      expect(screen.getByRole("heading", { name: "drafts" }).title).toBe("/notes/drafts");
      expect(screen.queryByRole("button", { name: "alpha.md" })).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "↑ Up" }));

      expect(await screen.findByRole("button", { name: "alpha.md" })).not.toBeNull();
      expect(onFileSelect).not.toHaveBeenCalled();
    });

    it("opens a file from the folder browsed to", async () => {
      mockCommands();
      const onFileSelect = vi.fn();
      renderSidebar({ onFileSelect });
      await userEvent.click(await screen.findByRole("button", { name: "drafts/" }));

      await userEvent.click(await screen.findByRole("button", { name: "idea.md" }));

      expect(onFileSelect).toHaveBeenCalledWith("/notes/drafts/idea.md");
    });

    it("has no Up where there is no folder above", async () => {
      mockCommands();
      renderSidebar();

      await userEvent.click(await screen.findByRole("button", { name: "↑ Up" }));

      expect(await screen.findByRole("button", { name: "notes/" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "↑ Up" })).toBeNull();
    });

    it("offers the way back only away from the open file's folder", async () => {
      mockCommands();
      renderSidebar();
      await screen.findByRole("button", { name: "current.md" });
      expect(screen.queryByRole("button", { name: BACK })).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "drafts/" }));
      await userEvent.click(await screen.findByRole("button", { name: BACK }));

      expect(invoke).toHaveBeenLastCalledWith("list_folder", { location: "/notes" });
      const current = await screen.findByRole("button", { name: "current.md" });
      expect(current.className).toContain("active");
      expect(screen.queryByRole("button", { name: BACK })).toBeNull();
    });

    it("follows the document to its folder", async () => {
      mockCommands();
      const { rerender } = renderSidebar();
      await screen.findByRole("button", { name: "current.md" });

      mockCommands({ docFolder: DRAFTS });
      rerender(<Sidebar currentPath="/notes/drafts/idea.md" onFileSelect={vi.fn()} />);

      const opened = await screen.findByRole("button", { name: "idea.md" });
      expect(opened.className).toContain("active");
      expect(screen.queryByRole("button", { name: BACK })).toBeNull();
    });

    it("stays put and says why when a folder can't be listed", async () => {
      mockCommands({ folders: { "/notes/drafts": new Error("Failed to read directory: denied") } });
      renderSidebar();

      await userEvent.click(await screen.findByRole("button", { name: "drafts/" }));

      expect((await screen.findByRole("alert")).textContent).toBe(
        "Failed to read directory: denied"
      );
      expect(screen.getByRole("button", { name: "alpha.md" })).not.toBeNull();
      expect(screen.getByRole("heading", { name: "notes" })).not.toBeNull();
    });

    // An S3 policy may allow reading an object and not listing beside it.
    it("names the folder from the document when its own can't be listed", async () => {
      mockCommands({ docFolder: new Error("AccessDenied") });
      renderSidebar({ currentPath: "s3://bucket/team/plan.md" });

      expect((await screen.findByRole("alert")).textContent).toBe("AccessDenied");
      expect(screen.getByRole("heading", { name: "team" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "↑ Up" })).toBeNull();
    });

    it("says when a folder is empty, or its listing cut short", async () => {
      const empty = { ...DRAFTS, files: [] };
      mockCommands({
        docFolder: { ...NOTES, truncated: true },
        folders: { "/notes/drafts": empty },
      });
      renderSidebar();

      expect(await screen.findByText("Showing only the first entries")).not.toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "drafts/" }));
      expect(await screen.findByText("No folders or markdown files here")).not.toBeNull();
    });
  });

  describe("floating over the text (#164)", () => {
    it("is marked floating only with onDismiss", async () => {
      mockCommands();
      const { rerender } = renderSidebar();
      const files = screen.getByRole("complementary", { name: "Files" });
      expect(files.className).toBe("sidebar");

      rerender(
        <Sidebar currentPath="/notes/current.md" onFileSelect={vi.fn()} onDismiss={vi.fn()} />
      );
      expect(files.className).toBe("sidebar floating");
      await screen.findByRole("button", { name: "alpha.md" });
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
      await screen.findByRole("button", { name: "alpha.md" });
      return onDismiss;
    }

    it("closes on Escape, marking it handled, and on a press elsewhere", async () => {
      const onDismiss = await renderFloating();

      fireEvent.pointerDown(screen.getByRole("button", { name: "alpha.md" }));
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
      await screen.findByRole("button", { name: "alpha.md" });

      expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    });
  });
});
