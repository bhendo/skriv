import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchBar } from "../../components/SearchBar";

describe("SearchBar", () => {
  afterEach(cleanup);

  const defaultProps = {
    matchCount: 0,
    activeIndex: -1,
    caseSensitive: false,
    query: "",
    onQueryChange: vi.fn(),
    onNext: vi.fn(),
    onPrev: vi.fn(),
    onToggleCaseSensitive: vi.fn(),
    onReplace: vi.fn(),
    onReplaceAll: vi.fn(),
    onClose: vi.fn(),
  };

  it("renders input, buttons, and match count", () => {
    render(<SearchBar {...defaultProps} matchCount={3} activeIndex={0} />);
    expect(screen.getByRole("textbox")).not.toBeNull();
    expect(screen.getByText("1/3")).not.toBeNull();
    expect(screen.getByLabelText("Previous match")).not.toBeNull();
    expect(screen.getByLabelText("Next match")).not.toBeNull();
    expect(screen.getByLabelText("Case sensitive")).not.toBeNull();
    expect(screen.getByLabelText("Close search")).not.toBeNull();
  });

  it("shows 'No results' for a query with no matches", () => {
    render(<SearchBar {...defaultProps} query="xyz" matchCount={0} activeIndex={-1} />);
    expect(screen.getByText("No results")).not.toBeNull();
  });

  it("shows empty count area before typing", () => {
    render(<SearchBar {...defaultProps} matchCount={0} activeIndex={-1} />);
    expect(screen.queryByText("No results")).toBeNull();
  });

  it("calls onQueryChange when typing", async () => {
    const onQueryChange = vi.fn();
    render(<SearchBar {...defaultProps} onQueryChange={onQueryChange} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "hello" } });
    expect(onQueryChange).toHaveBeenCalledWith("hello");
  });

  it("shows a new query and selects it when reopened while mounted", () => {
    const { rerender } = render(<SearchBar {...defaultProps} query="hello" focusKey={1} />);
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.value).toBe("hello");

    rerender(<SearchBar {...defaultProps} query="paragraph" focusKey={2} />);
    expect(input.value).toBe("paragraph");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "paragraph".length]);
  });

  it("calls onNext when Enter is pressed in input", async () => {
    const onNext = vi.fn();
    render(<SearchBar {...defaultProps} onNext={onNext} matchCount={2} activeIndex={0} />);
    const input = screen.getByRole("textbox");
    await userEvent.click(input);
    await userEvent.keyboard("{Enter}");
    expect(onNext).toHaveBeenCalled();
  });

  it("calls onClose when Escape is pressed in input", async () => {
    const onClose = vi.fn();
    render(<SearchBar {...defaultProps} onClose={onClose} />);
    const input = screen.getByRole("textbox");
    await userEvent.click(input);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onPrev when Shift+Enter is pressed", async () => {
    const onPrev = vi.fn();
    render(<SearchBar {...defaultProps} onPrev={onPrev} matchCount={2} activeIndex={1} />);
    const input = screen.getByRole("textbox");
    await userEvent.click(input);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onPrev).toHaveBeenCalled();
  });

  it("toggles case sensitivity", async () => {
    const onToggle = vi.fn();
    render(<SearchBar {...defaultProps} onToggleCaseSensitive={onToggle} />);
    await userEvent.click(screen.getByLabelText("Case sensitive"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("auto-focuses input on render", () => {
    render(<SearchBar {...defaultProps} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });

  it("hides the replace row by default", () => {
    render(<SearchBar {...defaultProps} />);
    expect(screen.queryByPlaceholderText("Replace...")).toBeNull();
    expect(screen.queryByLabelText("Replace")).toBeNull();
  });

  it("chevron toggles the replace row", async () => {
    render(<SearchBar {...defaultProps} />);
    await userEvent.click(screen.getByLabelText("Toggle replace"));
    expect(screen.getByPlaceholderText("Replace...")).not.toBeNull();
    await userEvent.click(screen.getByLabelText("Toggle replace"));
    expect(screen.queryByPlaceholderText("Replace...")).toBeNull();
  });

  it("shows replace input and buttons when initialShowReplace is set", () => {
    render(<SearchBar {...defaultProps} initialShowReplace />);
    expect(screen.getByPlaceholderText("Replace...")).not.toBeNull();
    expect(screen.getByLabelText("Replace")).not.toBeNull();
    expect(screen.getByLabelText("Replace all")).not.toBeNull();
  });

  it("still auto-focuses the find input when replace row is shown", () => {
    render(<SearchBar {...defaultProps} initialShowReplace />);
    expect(document.activeElement).toBe(screen.getByPlaceholderText("Find..."));
  });

  it("passes the typed replace text when Enter is pressed in the replace input", async () => {
    const onReplace = vi.fn();
    render(<SearchBar {...defaultProps} initialShowReplace onReplace={onReplace} />);
    await userEvent.type(screen.getByPlaceholderText("Replace..."), "world");
    await userEvent.keyboard("{Enter}");
    expect(onReplace).toHaveBeenCalledWith("world");
  });

  it("calls onClose when Escape is pressed in the replace input", async () => {
    const onClose = vi.fn();
    render(<SearchBar {...defaultProps} initialShowReplace onClose={onClose} />);
    await userEvent.click(screen.getByPlaceholderText("Replace..."));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("passes the typed replace text to the Replace and All buttons", async () => {
    const onReplace = vi.fn();
    const onReplaceAll = vi.fn();
    render(
      <SearchBar
        {...defaultProps}
        initialShowReplace
        onReplace={onReplace}
        onReplaceAll={onReplaceAll}
      />
    );
    await userEvent.type(screen.getByPlaceholderText("Replace..."), "world");
    await userEvent.click(screen.getByLabelText("Replace"));
    expect(onReplace).toHaveBeenCalledWith("world");
    await userEvent.click(screen.getByLabelText("Replace all"));
    expect(onReplaceAll).toHaveBeenCalledWith("world");
  });
});
