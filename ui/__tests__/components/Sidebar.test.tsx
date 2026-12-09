import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke, listen, fireListeners, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { Sidebar, type DirEntryInfo } from "../../components/Sidebar";

const FOLDER_FILES: DirEntryInfo[] = [
  { name: "alpha.md", path: "/notes/alpha.md" },
  { name: "current.md", path: "/notes/current.md" },
];

function mockCommands({ folderFiles = FOLDER_FILES, recentFiles = [] as string[] } = {}) {
  invoke.mockImplementation((cmd: unknown) => {
    if (cmd === "list_markdown_files") return Promise.resolve(folderFiles);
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

    expect(invoke).not.toHaveBeenCalledWith("list_markdown_files", expect.anything());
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

  it("tolerates null command results (e2e mock default)", async () => {
    invoke.mockResolvedValue(null);
    renderSidebar();

    expect(await screen.findByText("No recent files")).not.toBeNull();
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
