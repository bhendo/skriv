import { createRef } from "react";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { EditorView } from "@codemirror/view";
import { undoDepth } from "@codemirror/commands";
import { useCodeMirrorEditor } from "../../hooks/useCodeMirrorEditor";
import { livePreviewFormattingKeymap } from "../../live-preview/keymap";
import { sharedEditorExtensions } from "../../utils/editorSetup";
import type { EditorProps } from "../../types/editor";

/** An editor mode with just the shared extensions, on a real CodeMirror view. */
function TestEditor(props: EditorProps) {
  const containerRef = useCodeMirrorEditor({ ...props, extensions: sharedEditorExtensions });
  return <div ref={containerRef} className="test-editor" />;
}

function renderEditor(overrides: Partial<EditorProps> = {}) {
  const viewRef = createRef<EditorView>();
  const props: EditorProps = {
    defaultValue: "one",
    docVersion: 1,
    onChange: vi.fn(),
    viewRef,
    ...overrides,
  };
  const result = render(<TestEditor {...props} />);
  const rerender = (next: Partial<EditorProps>) =>
    result.rerender(<TestEditor {...props} {...next} />);
  return { ...result, viewRef, rerender };
}

describe("useCodeMirrorEditor", () => {
  it("puts its view in the App-owned ref while mounted", () => {
    const { container, viewRef, unmount } = renderEditor();

    const view = viewRef.current!;
    expect(view.state.doc.toString()).toBe("one");
    expect(container.querySelector(".test-editor .cm-editor")).toBe(view.dom);

    unmount();
    expect(viewRef.current).toBeNull();
  });

  it("reports edits through the latest onChange", () => {
    const { viewRef, rerender } = renderEditor();
    const latest = vi.fn();
    rerender({ onChange: latest });

    viewRef.current!.dispatch({ changes: { from: 0, insert: "x" } });
    expect(latest).toHaveBeenCalledOnce();
  });

  it("replaces the buffer and its undo history when docVersion changes", () => {
    const { viewRef, rerender } = renderEditor();
    const view = viewRef.current!;
    view.dispatch({ changes: { from: 0, insert: "edit " } });
    expect(undoDepth(view.state)).toBe(1);

    rerender({ defaultValue: "two", docVersion: 2 });
    expect(viewRef.current).toBe(view); // same view, new state
    expect(view.state.doc.toString()).toBe("two");
    expect(undoDepth(view.state)).toBe(0);
  });

  it("ignores a save echo: new content without a docVersion bump", () => {
    const { viewRef, rerender } = renderEditor();
    viewRef.current!.dispatch({ changes: { from: 3, insert: " typed" } });

    rerender({ defaultValue: "one" }); // the saved text, behind the buffer
    expect(viewRef.current!.state.doc.toString()).toBe("one typed");
  });

  it("calls onViewReady whenever the view's state starts over (#124)", () => {
    const onViewReady = vi.fn();
    const { rerender } = renderEditor({ onViewReady });
    expect(onViewReady).toHaveBeenCalledOnce();

    rerender({ defaultValue: "two", docVersion: 2 });
    expect(onViewReady).toHaveBeenCalledTimes(2);
  });

  // #180: an S3 document is read-only. Commands dispatch changes directly,
  // so CodeMirror's readOnly facet alone doesn't stop them.
  describe("readOnly", () => {
    const bold = livePreviewFormattingKeymap.find((b) => b.key === "Mod-b")!.run!;

    it("refuses typing-like edits and commands, but not the cursor", () => {
      const onChange = vi.fn();
      const { viewRef } = renderEditor({ readOnly: true, onChange });
      const view = viewRef.current!;
      expect(view.state.readOnly).toBe(true);

      view.dispatch({ changes: { from: 0, insert: "x" } });
      view.dispatch({ selection: { anchor: 0, head: 3 } });
      bold(view);

      expect(view.state.doc.toString()).toBe("one");
      expect(view.state.selection.main.head).toBe(3);
      expect(onChange).not.toHaveBeenCalled();
    });

    it("stays read-only across a new document", () => {
      const { viewRef, rerender } = renderEditor({ readOnly: true });
      rerender({ readOnly: true, defaultValue: "two", docVersion: 2 });

      viewRef.current!.dispatch({ changes: { from: 0, insert: "x" } });
      expect(viewRef.current!.state.doc.toString()).toBe("two");
    });

    it("allows edits once lifted without a new document (Save As)", () => {
      const onChange = vi.fn();
      const { viewRef, rerender } = renderEditor({ readOnly: true, onChange });
      rerender({ readOnly: false, onChange });

      const view = viewRef.current!;
      expect(view.state.readOnly).toBe(false);
      view.dispatch({ changes: { from: 0, insert: "x" } });
      expect(view.state.doc.toString()).toBe("xone");
      expect(onChange).toHaveBeenCalledOnce();
    });
  });
});
