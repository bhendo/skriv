import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke, resetTauriMocks } from "../mocks/tauri";

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { S3OpenDialog } from "../../components/S3OpenDialog";
import type { S3Listing } from "../../hooks/useS3Browser";
import { s3LocationPref } from "../../utils/prefs";

const NOTES: S3Listing = {
  folders: [{ name: "archive", path: "s3://bucket/notes/archive/" }],
  files: [{ name: "today.md", path: "s3://bucket/notes/today.md" }],
  truncated: false,
};

interface Backend {
  buckets?: string[] | null;
  folders?: Record<string, S3Listing | Error>;
  profiles?: string[];
}

/** Answer the dialog's commands from `backend`. */
function mockBackend({ buckets = ["bucket"], folders = {}, profiles = [] }: Backend = {}) {
  invoke.mockImplementation((cmd: unknown, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "list_aws_profiles":
        return Promise.resolve({ profiles, selected: null });
      case "set_aws_profile":
        return Promise.resolve(null);
      case "list_s3_buckets":
        return Promise.resolve(buckets);
      case "list_s3_folder": {
        const listing = folders[args?.location as string];
        if (listing instanceof Error) return Promise.reject(listing.message);
        return Promise.resolve(listing ?? { folders: [], files: [], truncated: false });
      }
    }
    return Promise.resolve(null);
  });
}

function renderDialog() {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  render(<S3OpenDialog onOpen={onOpen} onClose={onClose} />);
  return { onOpen, onClose };
}

describe("S3OpenDialog", () => {
  beforeEach(() => {
    resetTauriMocks();
    localStorage.clear();
  });

  it("starts at the bucket list and browses into a folder", async () => {
    mockBackend();
    renderDialog();

    await userEvent.click(await screen.findByRole("button", { name: "bucket/" }));

    expect(invoke).toHaveBeenCalledWith("list_s3_folder", { location: "s3://bucket/" });
    expect(screen.getByLabelText("S3 location")).toHaveProperty("value", "s3://bucket/");
    expect(await screen.findByText("No folders or markdown files here")).toBeTruthy();
    expect(s3LocationPref.load()).toBe("s3://bucket/");
  });

  it("opens a markdown file from the listing", async () => {
    s3LocationPref.store("s3://bucket/notes/");
    mockBackend({ folders: { "s3://bucket/notes/": NOTES } });
    const { onOpen } = renderDialog();

    await userEvent.click(await screen.findByRole("button", { name: "today.md" }));

    expect(onOpen).toHaveBeenCalledWith("s3://bucket/notes/today.md");
  });

  it("goes up a folder, and from a bucket's root to the bucket list", async () => {
    s3LocationPref.store("s3://bucket/notes/");
    mockBackend({ folders: { "s3://bucket/notes/": NOTES } });
    renderDialog();

    await userEvent.click(await screen.findByRole("button", { name: "↑ Up" }));
    expect(invoke).toHaveBeenLastCalledWith("list_s3_folder", { location: "s3://bucket/" });

    await userEvent.click(await screen.findByRole("button", { name: "↑ Up" }));
    expect(invoke).toHaveBeenLastCalledWith("list_s3_buckets");
    expect(await screen.findByRole("button", { name: "bucket/" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "↑ Up" })).toBeNull();
  });

  it("navigates to a typed location, or opens a typed markdown file", async () => {
    mockBackend({ buckets: null, folders: { "s3://other/docs/": NOTES } });
    const { onOpen } = renderDialog();
    expect(await screen.findByText(/This profile can’t list buckets/)).toBeTruthy();

    const field = screen.getByLabelText("S3 location");
    await userEvent.type(field, "other/docs{Enter}");
    expect(await screen.findByRole("button", { name: "today.md" })).toBeTruthy();
    expect(field).toHaveProperty("value", "s3://other/docs/");

    await userEvent.clear(field);
    await userEvent.type(field, "s3://other/docs/readme.md{Enter}");
    expect(onOpen).toHaveBeenCalledWith("s3://other/docs/readme.md");
  });

  it("shows the backend's error", async () => {
    s3LocationPref.store("s3://bucket/");
    mockBackend({
      folders: { "s3://bucket/": new Error("The SSO session has expired; run aws sso login") },
    });
    renderDialog();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The SSO session has expired; run aws sso login"
    );
  });

  it("switches profiles and lists again with the new one", async () => {
    mockBackend({ profiles: ["default", "work"] });
    renderDialog();
    await screen.findByRole("option", { name: "work" });

    await userEvent.selectOptions(screen.getByRole("combobox"), "work");

    expect(invoke).toHaveBeenCalledWith("set_aws_profile", { profile: "work" });
    await waitFor(() =>
      expect(invoke.mock.calls.filter(([cmd]) => cmd === "list_s3_buckets")).toHaveLength(2)
    );

    await userEvent.selectOptions(screen.getByRole("combobox"), "Default");
    expect(invoke).toHaveBeenCalledWith("set_aws_profile", { profile: null });
  });

  it("drops a listing that a later navigation overtook", async () => {
    s3LocationPref.store("s3://bucket/slow/");
    let finishSlow: (listing: S3Listing) => void = () => {};
    invoke.mockImplementation((cmd: unknown, args?: Record<string, unknown>) => {
      if (cmd === "list_aws_profiles") return Promise.resolve({ profiles: [], selected: null });
      if (cmd === "list_s3_folder" && args?.location === "s3://bucket/slow/") {
        return new Promise((resolve) => (finishSlow = resolve));
      }
      if (cmd === "list_s3_folder") return Promise.resolve(NOTES);
      return Promise.resolve(null);
    });
    renderDialog();

    const field = screen.getByLabelText("S3 location");
    await userEvent.clear(field);
    await userEvent.type(field, "bucket/fast{Enter}");
    await screen.findByRole("button", { name: "today.md" });
    finishSlow({
      folders: [],
      files: [{ name: "stale.md", path: "s3://bucket/slow/stale.md" }],
      truncated: false,
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "today.md" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "stale.md" })).toBeNull();
  });

  it("closes on Escape", async () => {
    mockBackend();
    const { onClose } = renderDialog();
    await screen.findByRole("button", { name: "bucket/" });

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
