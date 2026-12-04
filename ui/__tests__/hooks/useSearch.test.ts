import { describe, it, expect, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getSearchQuery } from "@codemirror/search";
import { searchExtensions } from "../../utils/searchHighlight";
import { useSearch } from "../../hooks/useSearch";

const DOC = "Hello hello HELLO";
const views: EditorView[] = [];

function newView(): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc: DOC, extensions: searchExtensions }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

afterEach(() => {
  views.splice(0).forEach((v) => v.destroy());
});

/** useSearch over a view that can be swapped out, as a source-mode toggle does. */
function renderSearch() {
  let view = newView();
  const hook = renderHook(() => useSearch({ getView: () => view }));
  const replaceView = () => {
    view = newView();
    act(() => hook.result.current.handleViewReady());
    return view;
  };
  return { ...hook, replaceView };
}

describe("useSearch handleViewReady (#124)", () => {
  it("hands a new view the open query and recounts", () => {
    const { result, replaceView } = renderSearch();
    act(() => result.current.openSearch());
    act(() => result.current.handleQueryChange("hello"));

    const view = replaceView();
    expect(getSearchQuery(view.state).search).toBe("hello");
    expect(result.current.searchInfo.matchCount).toBe(3);
  });

  it("keeps the case setting", () => {
    const { result, replaceView } = renderSearch();
    act(() => result.current.openSearch());
    act(() => result.current.handleQueryChange("hello"));
    act(() => result.current.handleToggleCaseSensitive());

    const view = replaceView();
    expect(getSearchQuery(view.state).caseSensitive).toBe(true);
    expect(result.current.searchInfo.matchCount).toBe(1);
  });

  it("leaves a new view alone once the bar is closed", () => {
    const { result, replaceView } = renderSearch();
    act(() => result.current.openSearch());
    act(() => result.current.handleQueryChange("hello"));
    act(() => result.current.closeSearch());

    const view = replaceView();
    expect(getSearchQuery(view.state).search).toBe("");
  });
});
