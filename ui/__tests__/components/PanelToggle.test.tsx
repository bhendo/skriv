import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PanelToggle } from "../../components/PanelToggle";
import { MAC_UA, stubPlatform } from "../mocks/shortcuts";

describe("PanelToggle", () => {
  it("reflects an open panel via aria-pressed", () => {
    render(<PanelToggle shortcut="toggle-files" open={true} onToggle={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Toggle Files" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("reflects a closed panel via aria-pressed", () => {
    render(<PanelToggle shortcut="toggle-outline" open={false} onToggle={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Toggle Outline" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("names its shortcut's chord in the tooltip", () => {
    stubPlatform(MAC_UA);
    render(<PanelToggle shortcut="toggle-files" open={true} onToggle={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Toggle Files" }).title).toBe("Toggle Files (⌃⌘S)");
  });

  it("calls onToggle when clicked", async () => {
    const onToggle = vi.fn();
    render(<PanelToggle shortcut="toggle-files" open={true} onToggle={onToggle} />);
    await userEvent.click(screen.getByRole("button", { name: "Toggle Files" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });
});
