import { useState, useCallback, useRef } from "react";
import {
  SearchQuery,
  setSearchQuery,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceNext,
  replaceAll,
} from "@codemirror/search";
import type { EditorView } from "@codemirror/view";

interface UseSearchOptions {
  getView: () => EditorView | null;
}

interface SearchInfo {
  matchCount: number;
  activeIndex: number;
  caseSensitive: boolean;
}

function countMatches(view: EditorView): { matchCount: number; activeIndex: number } {
  const query = getSearchQuery(view.state);
  if (!query.valid) return { matchCount: 0, activeIndex: -1 };

  let count = 0;
  let activeIndex = -1;
  const head = view.state.selection.main.head;
  const cursor = query.getCursor(view.state.doc);
  let result = cursor.next();
  while (!result.done) {
    if (activeIndex === -1 && result.value.from >= head) {
      activeIndex = count;
    }
    count++;
    result = cursor.next();
  }
  if (count > 0 && activeIndex === -1) activeIndex = 0;
  return { matchCount: count, activeIndex };
}

export function useSearch({ getView }: UseSearchOptions) {
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [initialShowReplace, setInitialShowReplace] = useState(false);
  const [searchInfo, setSearchInfo] = useState<SearchInfo>({
    matchCount: 0,
    activeIndex: -1,
    caseSensitive: false,
  });
  // The hook owns the query. CodeMirror's search state is a copy, lost
  // whenever the view's state starts over (#124), so every command hands it
  // this one through applyQuery.
  const [query, setQuery] = useState("");
  const queryRef = useRef("");
  const caseSensitiveRef = useRef(false);
  const [focusKey, setFocusKey] = useState(0);

  const getSelectedText = useCallback((): string => {
    const view = getView();
    if (!view) return "";
    const { from, to } = view.state.selection.main;
    return from !== to ? view.state.sliceDoc(from, to) : "";
  }, [getView]);

  /** Hand CodeMirror the hook's query, with replace text for a replace. */
  const applyQuery = useCallback(
    (replace?: string) => {
      const view = getView();
      if (!view) return null;
      const sq = new SearchQuery({
        search: queryRef.current,
        caseSensitive: caseSensitiveRef.current,
        replace,
      });
      view.dispatch({ effects: setSearchQuery.of(sq) });
      return view;
    },
    [getView]
  );

  const handleQueryChange = useCallback(
    (text: string) => {
      queryRef.current = text;
      setQuery(text);
      const view = applyQuery();
      if (!view) return;
      setSearchInfo((prev) => ({ ...prev, ...countMatches(view) }));
    },
    [applyQuery]
  );

  const navigateMatch = useCallback(
    (command: (view: EditorView) => boolean) => {
      const view = getView();
      if (!view) return;
      command(view);
      setSearchInfo((prev) => ({ ...prev, ...countMatches(view) }));
    },
    [getView]
  );

  const handleNext = useCallback(() => navigateMatch(findNext), [navigateMatch]);
  const handlePrev = useCallback(() => navigateMatch(findPrevious), [navigateMatch]);

  // The replace text lives in SearchBar and rides in only when a replace is
  // actually invoked, so typing in the replace field costs no editor
  // transactions. replaceNext only replaces when the selection sits on a
  // match; otherwise it moves to the next match, so the first invocation
  // selects rather than edits.
  const replaceCommand = useCallback(
    (replaceText: string, command: (view: EditorView) => boolean) => {
      const view = applyQuery(replaceText);
      if (!view) return;
      command(view);
      setSearchInfo((prev) => ({ ...prev, ...countMatches(view) }));
    },
    [applyQuery]
  );

  const handleReplace = useCallback(
    (replaceText: string) => replaceCommand(replaceText, replaceNext),
    [replaceCommand]
  );
  const handleReplaceAll = useCallback(
    (replaceText: string) => replaceCommand(replaceText, replaceAll),
    [replaceCommand]
  );

  const handleToggleCaseSensitive = useCallback(() => {
    caseSensitiveRef.current = !caseSensitiveRef.current;
    const view = applyQuery();
    if (!view) return;
    setSearchInfo({ ...countMatches(view), caseSensitive: caseSensitiveRef.current });
  }, [applyQuery]);

  const open = useCallback(
    (withReplace: boolean) => {
      // A selection becomes the query; without one the current query stays
      // (empty after a close), so re-pressing Cmd+F just refocuses it.
      const selected = getSelectedText();
      if (selected) handleQueryChange(selected);
      setInitialShowReplace(withReplace);
      setIsSearchOpen(true);
      setFocusKey((k) => k + 1);
    },
    [getSelectedText, handleQueryChange]
  );

  const openSearch = useCallback(() => open(false), [open]);
  const openReplace = useCallback(() => open(true), [open]);

  // The view's state started over and lost CodeMirror's copy of the query
  // (#124). The query is empty whenever the bar is closed.
  const handleViewReady = useCallback(() => {
    if (queryRef.current) handleQueryChange(queryRef.current);
  }, [handleQueryChange]);

  const closeSearch = useCallback(() => {
    setIsSearchOpen(false);
    handleQueryChange("");
    getView()?.focus();
  }, [getView, handleQueryChange]);

  return {
    isSearchOpen,
    initialShowReplace,
    searchInfo,
    query,
    focusKey,
    openSearch,
    openReplace,
    closeSearch,
    handleQueryChange,
    handleNext,
    handlePrev,
    handleToggleCaseSensitive,
    handleReplace,
    handleReplaceAll,
    handleViewReady,
  };
}
