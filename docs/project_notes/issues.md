# Issues / Work Log

## Entries

### 2026-12-02 - #117: Remove dead code across backend, editor, and styles

- **Status**: Completed on branch `chore/117-remove-dead-code` (PR pending review)
- **Description**: Removed code nothing calls, found by grepping for callers. Backend: `get_file_info`, `unwatch_file`, `ValidatedPath::parent_dir`; `WindowState` keeps only the watcher (dropping it stops the watch and ends the debounce thread), starts the debounce thread after the watch is live, and emits `file-changed` without a payload; derived `Default`s; window and dialog capabilities narrowed to what JS uses. Frontend: the Milkdown-era mermaid surface API (`svgContainer`, `hide`/`show`, `closeOverlay`, `OverlayHandle.getTransform`), `clipboardLinkKeyBinding`, unused barrel re-exports and type exports, source mode's fallback highlighter, `EditorHandle.getMarkdown`. Styles: ~50 unreachable `var()` fallbacks, duplicate toolbar and table-code rules, `transform-origin` that panzoom sets inline. Two dark-mode color bugs fixed: `.mermaid-error` hard-coded `#c0392b` (light-mode red), and the active search case toggle hard-coded white text on the light dark-mode primary (about 1.7:1 contrast). A Vitest guard (`ui/__tests__/theme/palette.test.ts`) now fails on any literal color in `skriv.css` outside the oneDark `--pm-syntax-*` palette and black scrims. The e2e fixture now fails a test on any unhandled Tauri mock command instead of logging a warning nobody reads.
- **URL**: https://github.com/bhendo/skriv/issues/117
- **Notes**: The e2e mock was pruned from data, not guesses: a temporary hook logged every invoked command across the suite (14 distinct). Checking #112's open link-click question found that links don't open at all (`window.open` is dropped without an `on_new_window` handler; the opener plugin's script only catches `<a>` clicks), filed as #127, so the opener plugin and its mock's `open_url` stay. Review items that aren't dead code went to #120 (banner styles, `focus_window_for_path` duplication, replacing `EditorHandle` with an App-owned view ref) and #121 (mock enforcing capabilities, then narrowing `core:default`).

### 2026-12-02 - #116: Source mode highlights markdown without GFM

- **Status**: Completed on branch `bug/116-source-mode-gfm` (PR pending review)
- **Description**: Source mode built its language with `markdown({ codeLanguages: languages })`, which falls back to plain CommonMark: no table or strikethrough nodes, and YAML frontmatter parsed as a horizontal rule plus a setext heading. Both editors' languages now live in `ui/markdown/language.ts` on the same grammar (GFM + ProseMark's syntax extensions): `livePreviewMarkdown` uses `markdownSyntaxExtensions` unchanged; `sourceMarkdown` leaves out `additionalMarkdownSyntaxTags`. Unit tests parse through both languages (GFM nodes, `Frontmatter`) and highlight through oneDark; the GFM/frontmatter tests fail with the old source-mode config.
- **URL**: https://github.com/bhendo/skriv/issues/116
- **Notes**: Sharing ProseMark's whole bundle first regressed source-mode colors: `additionalMarkdownSyntaxTags` defines no nodes but retags `HeaderMark`, `ListMark`, `URL` and `FencedCode` with parentless ProseMark tags, so oneDark stopped coloring `#`, list markers and URLs. Leaving it out of source mode keeps node names identical (parse parity holds). Added `@lezer/highlight` as a devDependency for the highlight test: a stale non-pnpm copy in `node_modules/@lezer/` (with other March leftovers: cpp, css, go, ...) resolved to a different module instance than the parser's, and CI's strict pnpm install couldn't resolve the undeclared import at all. Component tests now mock `../../markdown/language` instead of its internals; `list-indent.test` uses `livePreviewMarkdown`. Rest of the editor-setup duplication stays with #120.

### 2026-12-02 - #115: Cmd+F with a new selection leaves the old query in the search input

- **Status**: Completed on branch `bug/115-search-stale-query` (PR pending review)
- **Description**: `SearchBar` seeded its own `query` state from `initialQuery` once, on mount, and the bar stays mounted while the editor takes focus, so a re-open with a new selection updated CodeMirror's query and the count but not the input. `useSearch` now owns the query and `SearchBar` is a controlled input: a selection replaces the query on every open, an open without one keeps it (and re-selects it for typing over), and a close clears it. `initialQuery` is gone. New e2e case (fails on the old code with the input still showing "hello") and a unit test for a re-render with a new query.
- **URL**: https://github.com/bhendo/skriv/issues/115
- **Notes**: Typing into the find field already re-rendered App via `setSearchInfo`, so lifting the query costs no extra renders. The review found a second, older gap: CodeMirror's search state is lost when Cmd+M rebuilds the view or a file reloads, so the bar keeps its text with no highlights and find-next opens CodeMirror's own panel. A `useSearch` effect keyed on `sourceMode`/`docVersion` can't fix it: React StrictMode (dev, e2e) remounts the new editor after the parent effect has re-applied the query, and instrumenting the highlight plugin showed it constructed a second time on a fresh view. Filed as #124 (editors should notify `useSearch` when a view's state starts over; fits #120).

### 2026-12-02 - #114: Second launch resolves relative command-line paths against the running app's directory

- **Status**: Completed on branch `bug/114-cli-relative-paths` (PR pending review)
- **Description**: Command-line paths now resolve against an explicit base directory (`cli_paths(argv, cwd)`, shared by startup and the single-instance callback): the second launch's forwarded cwd (previously ignored as `_cwd`), or this process's launch dir at startup. `file://` arguments go through `Url::to_file_path`, so percent-encoded paths (`My%20Notes.md`) resolve. The old `cwd.parent()` fallback (for `tauri dev`, which runs the binary from `src-tauri/`) could silently open `../foo.md` in release and applied to second launches too; it is replaced by a debug-only startup base of pnpm's `INIT_CWD` (the directory `pnpm tauri dev` was typed in), so the resolver itself behaves the same in every build. Six unit tests cover the resolver and argv handling.
- **URL**: https://github.com/bhendo/skriv/issues/114
- **Notes**: Kept the canonicalize in `resolve_file_path` even though `open_or_focus_paths` canonicalizes again: it filters out arguments that don't exist, so `skriv missing.md` still opens a blank window rather than nothing.

### 2026-12-01 - #113: Stable Rust, working CI build caches, lean release builds

- **Status**: Completed on branch `chore/113-stable-rust-ci-caches` (PR pending review)
- **Description**: First item of the #112 cleanup audit. Back to stable Rust (`.mise.toml`, CI) by dropping `[unstable] build-dir-new-layout`; the shared `build-dir` stays (ADR-006). CI overrides `CARGO_BUILD_BUILD_DIR` to `src-tauri/target` so rust-cache caches compiled deps, runs on pushes to `main` and saves caches only there so PRs start warm, cancels superseded PR runs, and drops the unused `sccache-action`. Removed the mobile-scaffold `crate-type` (every build wrote a 235 MB static library) and `cfg_attr(mobile)`; added a release profile (`lto`, `codegen-units = 1`, `opt-level = "s"`, `strip`). Fixed doc drift in CLAUDE.md, README, key_facts (recents), and the Cargo description.
- **URL**: https://github.com/bhendo/skriv/issues/113
- **Notes**: Release binary 13,917,536 → 6,645,184 bytes (−52%); a cold `tauri build` spends ~2 min in cargo with LTO. The CI cache win only shows after merge: the first push run on `main` saves the cache that later PRs restore. Locally, `~/.cargo/build/skriv` still holds artifacts from past nightlies; `cargo clean` in `src-tauri/` reclaims them (the next build recompiles once).

### 2026-12-01 - #110: Table preview renders autolinks and bare URLs as nothing

- **Status**: Completed on branch `bug/110-table-cell-urls` (PR pending review)
- **Description**: Table preview cells hide syntax marks per owning node (`HIDDEN_MARK`) instead of by name alone, so autolinks and bare URLs render as link-styled text and count toward height estimates; links and images render only their label, dropping a stray space before a link title. Unit tests cover autolinks, bare URLs, link/image/reference labels, and the estimator measuring an autolink (4 fail on the old code).
- **URL**: https://github.com/bhendo/skriv/issues/110
- **Notes**: Found in #108's review; the reported 27-table document has no URLs in its tables, so it renders unchanged. Autolinks render without `<>` in table previews (as GFM does) but keep them in the main editor, where ProseMark has no autolink hide spec.

### 2026-12-01 - #108: Table preview shows backslash escapes literally

- **Status**: Completed on branch `bug/108-table-cell-escapes` (PR pending review)
- **Description**: Table preview cells render escapes as their character (`EscapeMark` skipped like other syntax marks) and unescape `\|` inside code spans per GFM's table rule, with bounded per-range searches. The reported 27-table document went from 16 rendered `\|` to 0. Unit tests cover escape rendering, code-span pipe unescaping, literal non-pipe escapes in code, click mapping across the split, and the estimator measuring without backslashes.
- **URL**: https://github.com/bhendo/skriv/issues/108
- **Notes**: Follow-up found in review: `SKIPPED_NODES` skips `URL` regardless of parent, so autolinks and bare URLs render as nothing in table cells; a parent-keyed skip map mirroring ProseMark's hide specs would fix it. HTML tags and entities show literally in cells, consistent with the main editor.

### 2026-12-01 - #106: Table preview shifts cells left past an empty cell

- **Status**: Completed on branch `bug/106-table-empty-cells` (PR pending review)
- **Description**: Table preview cells now come from the segments between each row's pipes (`rowCells`) instead of lezer's `TableCell` nodes, which skip empty cells, and body rows are padded/truncated to the header's width per GFM. Empty cells are clickable to their own source position. Unit tests cover empty body/header cells, rows without outer pipes, trailing empty cells with escaped pipes, short/long rows, alignment after an empty cell, and empty-cell click mapping (7 fail on the old code).
- **URL**: https://github.com/bhendo/skriv/issues/106
- **Notes**: Found while testing: backslash escapes in preview cells render literally (`x \| y` shows the backslash, also inside code spans; GFM shows `x | y`), which affects real reports with escaped pipes in code. Not fixed here.

### 2026-12-01 - #104: Unrendered tables are estimated at one line, so the scrollbar jumps

- **Status**: Completed on branch `bug/104-table-height-estimates` (PR pending review)
- **Description**: `TableWidget` now has a real `estimatedHeight`, computed lazily from the table source by `estimateTableHeight` (auto-table-layout model sharing the renderer's inline walk and table parse). Layout is seeded from the editor host before the view exists (`seedTableLayout`, reading `--skriv-editor-max-width` and `--skriv-editor-padding-x`) and kept current by a ResizeObserver on the content DOM. On the 27-table report: document height error at load −41% → −8%, largest scroll correction 2,880px → 306px; at a 900px window −12%. New e2e `table-height.spec.ts` (fails on old code at 63% error) and estimator unit tests.
- **URL**: https://github.com/bhendo/skriv/issues/104
- **Notes**: `source-mode.spec.ts`'s large-table toggle test relied on one-line estimates keeping the paragraphs below the table rendered at load; it now scrolls down in steps until its click target is drawn. Residual document error comes from CodeMirror's own estimates for undrawn non-table lines (headings, rules). Follow-ups: mermaid diagrams have the same one-line estimate; a parse cache could avoid re-parsing a table in toDOM right after estimating it (µs for typical tables).

### 2026-12-01 - #100: Clicks near tables leave the cursor away from the click target in long documents

- **Status**: Completed on branch `bug/100-click-drift-near-tables` (PR pending review)
- **Description**: Three fixes so a click puts the cursor on the text under the pointer and keeps it there. (1) Table and mermaid preview spacing moved from margin to padding — CodeMirror measures blocks without margins, so each rendered widget drifted the height map 25.6px and clicks resolved lines below the pointer. (2) Table preview clicks map to the exact source character (source-offset text nodes + caret hit-test, cell-start fallback) instead of the table's header line. (3) `pointerAnchorExtension` pins the clicked position to its mousedown viewport offset through fold/unfold reflow; widget activations (`focusWidgetSource`) pin the same way. On the reported 27-table document: text-line clicks 63/78 → 77/77 on target (≤5px from the pointer), table-cell clicks 0/18 → 18/18 (median 3px).
- **URL**: https://github.com/bhendo/skriv/issues/100
- **Notes**: Out of scope, recorded on the issue: lezer emits no `TableCell` for empty cells, so `renderTablePreview` shifts the rest of the row left; `TableWidget` has no `estimatedHeight`, so unrendered tables are estimated at one line. Cell-click pins estimate the character's height within a long wrapped raw row proportionally (worst case seen: right row, 135px from the pointer).

### 2026-12-01 - #102: CI red on every PR: Node 26 LTS and Ubuntu 26.04 runners

- **Status**: Completed on branch `chore/102-bump-test-toolchain` (PR pending review)
- **Description**: Toolchain drift broke CI for every PR: Node 26's built-in `localStorage` shadowed jsdom's (13 unit tests), and Playwright 1.58.2 can't install browsers on the Ubuntu 26.04 `ubuntu-latest` image. Bumped `vitest` 4.1.2 → 5.1.2, `jsdom` 29.0.1 → 31.0.1, `@playwright/test` 1.58.2 → 1.65.1. `make check` (255 unit tests) and the e2e suite (79) pass on Node 26 with no overrides.
- **URL**: https://github.com/bhendo/skriv/issues/102
- **Notes**: Unblocks #101, whose CI failures were this drift. Rejected: `NODE_OPTIONS=--no-experimental-webstorage` (hides the clash until Node drops the flag) and pinning Node 24 / `ubuntu-24.04` (diverges from `.mise.toml`'s `lts`).

### 2026-08-14 - #98: Show file location: macOS proxy icon and folder path in window title

- **Status**: Completed on branch `feature/98-file-location-hints` (PR pending review)
- **Description**: The window title showed only the file's basename, so same-named files in different folders were indistinguishable. Two hints added: (1) the window title now includes the home-abbreviated parent directory (`ideas.md — ~/Documents/notes — Edited`), composed by a pure `windowTitle()` in `ui/utils/path.ts` with home from `homeDir()`; (2) the macOS title-bar proxy icon now points at the document (`NSWindow setRepresentedFilename` via objc2-app-kit, confined to the new `src-tauri/src/platform.rs`), giving cmd-click ancestor navigation and Finder-style icon dragging. The backend sets it inside `open_document`/`write_new_file` where the path is already validated — no frontend round-trip, no new command. No-op off macOS.
- **URL**: https://github.com/bhendo/skriv/issues/98
- **Notes**: `useFile` no longer returns `fileName` (title composition derives it; the hook's only consumer stopped using it). E2E Tauri mock answers `plugin:path|resolve_directory` for BaseDirectory.Home only, so other directory helpers still hit the unhandled-command warning. `homeDir()` failure (e.g. browser harness) falls back to the unabbreviated directory. objc2 crates are declared with `default-features = false` — the default feature would drag every AppKit binding module into the shared build.

### 2026-08-14 - #96: Remove the sensitive-directory blocklist

- **Status**: Completed on branch `bug/96-remove-sensitive-dir-blocklist` (PR pending review)
- **Description**: `scope.rs` rejected any path containing `.ssh`, `.gnupg`, `.aws`, `.config`, or `.kube`, which blocked legitimate markdown the user explicitly opened (reported against a Claude scratchpad file). Removed `SENSITIVE_DIRS`, `is_inside_sensitive_dir`, and the `forbid_directory` loop. Remaining directory policy is scoped to what it protects: `authorize_scope_dir` (canonicalize + refuse `/`) guards asset-scope expansion only, and the sidebar listing no longer routes through it. The markdown extension allowlist and the empty-by-default, non-recursive asset-protocol scope remain the security boundary. Decision recorded as ADR-005.
- **URL**: https://github.com/bhendo/skriv/issues/96
- **Notes**: The reported failure path was under `/private/tmp`, which the old blocklist should never have matched — if opening there still fails after this change, the error banner text is needed to find the real cause.

### 2026-08-14 - #94: Modernize and refine the app icon

- **Status**: Completed on branch `chore/94-modernize-app-icon` (PR pending review)
- **Description**: Replaced the painted stone-slab bitmap icon with a vector master: a gold Sowilo rune inlaid in a slate squircle (Big Sur-style margin and baked shadow). The letterform keeps the original's character — blunt peak, hooked top arm, steep zigzag, chisel-point exit stroke (proportions extracted from the old bitmap's gold-pixel geometry) — rendered as clean computed fills with a carve inner-shadow, directional lips, and subtle grain/striations instead of photographic texture. All platform assets (icns, ico, PNG sizes, iOS/Android sets) regenerated via `tauri icon`.
- **URL**: https://github.com/bhendo/skriv/issues/94
- **Notes**: Master at `src-tauri/icons/icon.svg`; `make icon` re-renders and regenerates everything. Rune outline paths come from `src-tauri/icons/rune_outline.py` (see key_facts.md, App Icon).

### 2026-08-13 - #92: Flaky Test UI: list-indent tests can see an incomplete syntax tree on slow runners

- **Status**: Completed on branch `bug/92-list-indent-flaky-parse` (PR pending review)
- **Description**: CI-only flake: the headless test harness ran commands against a state whose initial parse budget hadn't necessarily covered the doc, so `syntaxTree(state)` consumers could see no list nodes and bail. `makeState` now forces a full parse with `ensureSyntaxTree` before the command runs. Root-cause analysis in bugs.md.
- **URL**: https://github.com/bhendo/skriv/issues/92
- **Notes**: Surfaced on PR #91's CI run; only `ui/live-preview/list-indent.ts` reads `syntaxTree`, so the other headless harnesses (links, editorPosition) don't need the guard.

### 2026-08-13 - #90: Scroll region stops at the prose column instead of the window edge

- **Status**: Completed — merged in PR #91
- **Description**: The centering `max-width` + auto margins moved from the editor wrappers to `.cm-content` (`ui/theme/skriv.css`), so `.cm-scroller` spans the pane: scrollbar at the window edge, wheel scrolling works over the side margins. A `.cm-scroller:has(.cm-gutters)` rule centers a gutter together with the column (keyed on gutter presence, not editor identity, so either editor gaining or losing gutters keeps the layout). New `marginClickExtension` (`ui/utils/marginClick.ts`, installed in both editors) re-dispatches bare scroller mousedowns as clones on the content DOM — CodeMirror's own mouse handling listens there and resolves everything from event coordinates, so margin click, shift-click, double-click, and drag all keep native semantics.
- **URL**: https://github.com/bhendo/skriv/issues/90
- **Notes**: Regression spec `e2e/tests/scroll-region.spec.ts` covers scroller geometry, margin wheel + click, and source-mode gutter adjacency. The `@codemirror/view` mocks in the component tests gained `ViewPlugin.define`. Visible side effect: source mode's surface background now fills the whole pane instead of a centered column.

### 2026-08-13 - #2: Auto-save with on/off toggle

- **Status**: Completed on branch `feature/2-auto-save` (not yet merged)
- **Description**: New `ui/hooks/useAutoSave.ts` saves 1s (`AUTO_SAVE_DEBOUNCE_MS`) after the last edit and immediately on window blur; untitled documents never auto-save. The preference (`skriv:auto-save` in localStorage via `ui/utils/autoSavePref.ts`, default on) is read at schedule and fire time — not cached in React state — so every window follows a toggle with no cross-window sync. The toggle is a native File ▸ Auto Save checkbox: the shortcut registry gained chordless menu-only entries (excluded from keydown bindings and the cheatsheet), and a `sync_auto_save_menu` command mirrors the pref into the `CheckMenuItem` (handle managed in app state; frontend pushes state on window load and after each toggle). Closing a modified window with auto-save active saves silently and only falls back to the unsaved-changes prompt when that save fails.
- **URL**: https://github.com/bhendo/skriv/issues/2
- **Notes**: Prerequisite save-echo fixes, since auto-save turns latent races routine: `useFile` gained `docVersion` (bumped only on open/reload, never save) and both editors key their buffer resets on it instead of comparing content strings — via the shared `useShellDocSync` hook — so a keystroke outrunning an in-flight write can no longer trigger a buffer reset, and Cmd+S in source mode no longer kicks back to live preview (App's reset effect keyed [path, content] → [docVersion]; source mode now also survives open/reload; SourceEditor previously relied on the kickout remount for reloads). `useToc` keys on docVersion too (its `content` prop is gone). Saves guard `isModified` with an edit-generation counter and skip their state update entirely when the document was replaced mid-write; `editorHandoff` is stamped with its docVersion and invalidated during render (the clearing effect runs after child effects — too late). `saveFile` still echoes `content` into state so a mounting editor's no-handoff fallback is no staler than the last save. New `useLatestRef` hook replaces the hand-rolled prop-mirror refs in useAutoSave/useWindowClose. Debounce interval is deliberately not user-configurable (scope decision on the issue).

- **Status**: Closed (not planned)
- **Description**: Proposed wrapping Makefile targets in `mise exec` and adding an sccache fallback for environments without it. Closed without implementation: the plain Makefile + mise activation has been reliable across local and CI runs since the issue was filed, and the sccache failure mode it guarded against hasn't recurred.
- **URL**: https://github.com/bhendo/skriv/issues/61
- **Notes**: Reopen if toolchain drift or sccache flakiness reappears.

### 2026-08-13 - #85: Ordered lists renumber on Tab/Shift-Tab indent

- **Status**: Completed on branch `feature/85-ordered-list-renumber-indent` (not yet merged)
- **Description**: New `ui/live-preview/list-indent.ts` exports `indentListItem`/`dedentListItem` (StateCommands) and `listIndentKeymap`, bound ahead of `indentWithTab` in LivePreviewEditor. Tab nests a list item under its previous sibling — the whole `ListItem` extent moves, children and continuation lines included — indented to the sibling's content column (marker column + marker length + 1, so lezer actually parses it as nested; multi-digit markers give wider indents). Ordered runs renumber on both sides: the run left behind closes its gap, the joined run continues from its predecessor, and an item first at a new depth restarts at 1. Shift-Tab dedents to the parent item's column; the moved item's former following siblings become its children, realigned and renumbered from 1. Bullets move without number changes. Implementation is two-stage inside one dispatched transaction: whitespace-shift ChangeSet first, then the affected outermost list is reparsed from the shifted text with `sourceMarkdownParser` and every ordered run renumbered (first item keeps the run's start number unless flagged as newly placed); the two ChangeSets compose, so undo is a single step and selection maps through. A renumbered marker that changes digit count (9→10) shifts its item's continuation lines by the delta so children keep their nesting column.
- **URL**: https://github.com/bhendo/skriv/issues/85
- **Notes**: Deliberate choices: Tab on a run's first item and Shift-Tab at top level are swallowed (return true, no dispatch) rather than falling through — `indentWithTab` would distort the list; a selection spanning a paragraph and list items moves only the list items; code blocks/tables (even inside a list item) and blockquoted lists return false to the defaults (blockquoted list lines start with `> `, so line-start whitespace edits don't apply — a future `>`-aware variant could lift this). Mixed-delimiter edge: an ordered item indented after a differently-delimited or bullet run starts its own run at 1 rather than adopting the neighbor's delimiter. Unit tests build states with `markdown({ extensions: markdownSyntaxExtensions })` so `syntaxTree` matches editor parsing; the e2e asserts exact buffer text through the Cmd+S write mock.

### 2026-08-13 - #84: Depth-aware bullet markers for nested lists

- **Status**: Completed on branch `feature/84-depth-aware-bullet-markers` (not yet merged)
- **Description**: Unordered list markers now cycle Typora-style by nesting depth — • ◦ ▪, repeating from level 4. Root cause was upstream: `@prosemark/core`'s `bulletListExtension` replaces every `BulletList/ListItem/ListMark` with a fixed "•" widget (`eq()` true for any instance). Fix: `LivePreviewEditor` unpacks the `defaultFoldableSyntaxExtensions` bundle into its members and swaps that one for new `ui/live-preview/bullets.ts` — the same `foldableSyntaxFacet` spec shape with the upstream Task guard kept verbatim (task checkboxes untouched), depth computed by counting `BulletList`/`OrderedList` ancestors (a bullet under an ordered item is depth 2), and a widget that reuses `.cm-rendered-list-mark` so existing theming applies, with `eq()` comparing the glyph. Unit tests cover `listDepth`/`bulletGlyph` via the standalone-parser pattern from tables.test.ts; a new e2e test asserts glyphs by depth on a 4-level list and that a nested task item still renders a checkbox with no glyph.
- **URL**: https://github.com/bhendo/skriv/issues/84
- **Notes**: New re-diff point on @prosemark/core upgrades: the bundle membership in `lib/fold/index.ts`, alongside the existing `prosemarkBasicSetup()` diff (recorded in key_facts.md). The upstream export really is spelled `horizonalRuleExtension`.

### 2026-08-13 - #83: Mermaid layout width leak

- **Status**: Completed on branch `bug/83-mermaid-layout-width-leak` (not yet merged)
- **Description**: A wide mermaid diagram's natural render width sat in layout flow (the pan/zoom fit is a visual-only CSS transform on `.mermaid-svg-wrapper`) and inflated `.cm-content` past the pane, so the wide diagram never scaled down and every other diagram stretched to the inflated width. Fixed by floating the wrapper out of flow (`position: absolute` via a `.has-diagram` class in `ui/theme/skriv.css`) while it hosts an SVG; `render()` in `ui/mermaid/surface.ts` toggles the class per state — on for fresh/cached/last-good SVG, off for placeholder and error content, which stay in flow (with any stale explicit container height cleared) so those states still grow the container past its 60px min-height. E2e regression tests in `e2e/tests/mermaid.spec.ts`: the issue's wide flowchart must not widen `.cm-scroller` and must fit inside its container (including a fold/unfold round-trip through the SVG cache), and an invalid fence's `.mermaid-error` must be fully visible, not clipped
- **URL**: https://github.com/bhendo/skriv/issues/83
- **Notes**: Wide-flowchart test verified red without the fix (CSS rule temporarily neutralized) and green with it. The surface's `hide()`/`show()` display toggle doesn't disturb the fix — the class lives on the wrapper's classList and `show()` reattaches panzoom, which recomputes scale from post-fix geometry. `.mermaid-overlay-wrapper` (expand overlay) untouched: its content box is fixed-size, so it never had the leak

### 2026-08-12 - #77: Atomic open_document command

- **Status**: Completed on branch `refactor/77-atomic-open-document` (not yet merged)
- **Description**: The read_file + watch_file pair (fired concurrently via Promise.all in `useFile.openFile`) is now one `open_document` command: scope expansion → read → `WindowManager::watch_and_track`, with state changing only after every fallible step succeeds. `WindowState::watch` builds the new watcher _before_ dropping the old (swap-on-success), so a failed watch keeps the previous watch and its state intact; it also now takes the already-canonical `&Path` from ValidatedPath instead of re-canonicalizing a raw string. On failure, `release_unfulfilled_claim` drops the file_path that `create_window`/`open_or_focus_paths` pre-claim before the webview mounts — guarded on `watcher.is_none()`, because a window whose open ever succeeded has a live watcher, so a failed _reload_ of an already-loaded file keeps its mapping (the window still shows the file). `write_new_file` switched to `watch_and_track` too, losing its claim-before-watch ordering (the same defect class). Recents: recording moved out of the read path; `open_document` takes `record_recent`, and the frontend's new `reloadFile` passes false for both reload-after-external-change paths, so reloads no longer pollute the recents list.
- **URL**: https://github.com/bhendo/skriv/issues/77
- **Notes**: `focus_existing_window` deliberately stays a separate command: the unsaved-changes prompt must sit between the focus check and the buffer swap, so folding it in would either prompt users whose file is already open elsewhere or mutate backend state before the user confirms. Rust-side test seam: dev-dependency `tauri = { features = ["test"] }` + `tauri::test::mock_app()`, with `watch`/`watch_and_track` generic over `tauri::Runtime` (the documented Tauri pattern). Simplify-review skips, recorded: one `open_document(record_recent)` command instead of split open/reload commands (frontend already wraps the flag in named `openFile`/`reloadFile`); `unwatch_file` was found to have no frontend caller ever — dead command surface, left for a separate cleanup.

### 2026-08-12 - #33: Keyboard shortcut cheatsheet

- **Status**: Completed on branch `feature/33-shortcut-cheatsheet` (not yet merged)
- **Description**: Cmd+/ (Ctrl+/ elsewhere) or Help ▸ Keyboard Shortcuts toggles a modal dialog listing all shortcuts; Esc, backdrop click, or ✕ dismiss it. The registry (`ui/utils/shortcuts.ts`) gains a required `group` field so the sheet's sections derive from the single source of truth; formatting rows derive from new `FORMATTING_SHORTCUTS` in `ui/live-preview/keymap.ts`, which now also _generates_ `livePreviewFormattingKeymap` (label ↔ keys ↔ command declared once; the keymap parity test moved to the ProseMark package boundary, where derivation is impossible). New `ui/utils/editorKeymap.ts` exports `appDefaultKeymap` — CodeMirror's defaultKeymap minus bindings on registry chords, shared by both editors — because markdown defines HTML block-comment tokens, so toggleComment (Mod-/) would otherwise claim Cmd+/ inside the editor. menu.rs gains a Help submenu (`set_as_help_menu_for_nsapp` on macOS) with the parity-tested item; `displayEditorChord` renders CodeMirror key syntax via the same formatter as `displayChord`.
- **URL**: https://github.com/bhendo/skriv/issues/33
- **Notes**: The chord grammar in shortcuts.test.ts allows "/" only without Alt (Alt matchers derive `e.code` "Key\<letter\>", which has no punctuation form; generalize parseChord with a punctuation→code map if a chord like Cmd+, ever lands). `.search-btn` renamed to `.icon-btn`, now shared by SearchBar and the cheatsheet close button. Pre-existing bug found and e2e-verified while choosing the chord, **not fixed here**: Cmd+B with editor focus fires both ProseMark bold and the window-level toggle-sidebar handler — CodeMirror keymaps preventDefault but don't stopPropagation, and useKeyboardShortcuts doesn't check `e.defaultPrevented`; every registry chord that overlaps an editor binding double-fires this way. Needs a design call (bold-wins with the guard vs. re-chording the sidebar). Issue #33's shortcut list predates the #68 pivot (Cmd+Shift+E syntax toggling no longer exists).

### 2026-08-12 - #78: Single frontend shortcut registry with menu.rs parity check

- **Status**: Completed on branch `refactor/78-shortcut-registry`
- **Description**: New `ui/utils/shortcuts.ts` is the single source of truth for global chords: per-shortcut `id`, `label`, canonical Tauri accelerator string (`chord`), optional `nonMacChord` where the convention differs (replace's Ctrl+H), and menu presence (`"event"` emits `menu-<id>`, `"native"` is handled in Rust). Keydown matchers are _derived_ from the chord strings by `parseChord`/`shortcutBindings` — nothing is written twice, and an Alt chord automatically becomes an `e.code` matcher (mac hardware rewrites `e.key` under Alt, the trap that previously lived in a comment). `nonMacChord` drives both the tooltip and a `mac: false` binding, so displayed and bound chords cannot drift. Both hooks consume the registry — App passes one id-keyed `ShortcutHandlers` map to `useKeyboardShortcuts` (a thin `matchShortcut` dispatch) and `useMenuEvents` (listens for `MENU_EVENT_SHORTCUTS`); their hardcoded chord/event tables are gone. SearchBar and SidebarToggle tooltips render via `displayChord` (mac ⌥⇧⌘ symbols, Ctrl+… text elsewhere). Parity with `src-tauri/src/menu.rs` is test-enforced: `ui/__tests__/utils/shortcuts.test.ts` imports the Rust source via Vite `?raw` and regex-diffs ids/labels/accelerators/emit events against the registry in both directions, plus the silent-failure paths: every built item is `.item(&x)`-attached to a submenu and every menu id has an `on_menu_event` arm (canary test so regex rot fails loudly). Shared test mocks in `ui/__tests__/mocks/shortcuts.ts` (`makeShortcutHandlers`, `stubPlatform`, UA constants).
- **URL**: https://github.com/bhendo/skriv/issues/78
- **Notes**: Keydown matching is now exact on Alt/Shift, so Ctrl+Alt+S on Windows no longer fires plain Save (AltGr safety); Cmd+Alt+F replace still binds on all platforms as before. Cmd+E / Cmd+Alt+X stay in the ProseMark keymap (`ui/live-preview/keymap.ts`) — editor-internal, not global, so not in the registry. Gotcha: under Vitest's jsdom environment `import.meta.url` is `http://localhost/...`, so the parity test reads menu.rs via `?raw` import instead of `node:fs` (also avoids needing `@types/node`). Considered and skipped: a catch-all `id => emit_to_focused(app, &format!("menu-{id}"))` arm in menu.rs would remove one per-shortcut edit site but emits spurious events for predefined items; the parity test already catches a missing arm. Unblocks #33 (cheat sheet can render from the registry).

### 2026-08-12 - #23: Find and replace

- **Status**: Completed on branch `feature/23-find-and-replace` (not yet merged)
- **Description**: Replace row added to the search bar: Cmd+Alt+F opens it (Ctrl+H on Windows/Linux; Cmd+H deliberately left to macOS Hide), a chevron on the bar toggles it, Enter in the replace field replaces, Replace/All buttons (All is one undo step via CM `replaceAll`). Edit menu gains Find…/Find and Replace…. Cmd+G / Cmd+Shift+G find next/previous. Match highlighting was missing entirely — the built-in highlighter is panel-gated — so new `ui/utils/searchHighlight.ts` provides a viewport-scanning ViewPlugin, exported with `search()` as one `searchExtensions` bundle (ADR-004); the active match gets a stronger tint via new `--skriv-color-search-*` vars (light + dark). New `ui/utils/platform.ts` `isMacPlatform()` seam; tooltips show platform-correct chords. Replace text lives only in `SearchBar` and rides in at invocation, so typing in the replace field costs no editor transactions.
- **URL**: https://github.com/bhendo/skriv/issues/23
- **Notes**: First Replace activation selects the match, the second replaces it (CM `replaceNext` semantics, same as VS Code). Alt+F reports `key: "ƒ"` on mac hardware — the hook matches on `e.code`. Deferred from the simplify review: `countMatches` rescans the whole document on navigation (the counter's "next match from cursor" semantics depend on it; cheap at real document sizes), and match iteration exists in both `countMatches` and `searchHighlight` — unify if regex/whole-word search ever lands. Relates #78 (shortcut registry) for the tooltip/menu/hook chord triplication.

### 2026-08-12 - #65: Preserve cursor/scroll position across source-mode toggle

- **Status**: Completed on branch `feature/65-preserve-editor-position`
- **Description**: The issue predates the #68 pivot (it describes mapping ProseMirror offsets to markdown offsets); post-pivot both modes are CodeMirror views over the identical string, so offsets transfer directly. New `ui/utils/editorPosition.ts`: `captureEditorPosition` grabs the selection (`EditorSelection` reused as-is; CM collapses multi-range selections itself when the target state disallows them) and the top visible line via `lineBlockAtHeight(scrollTop - documentPadding.top)`. App's `handleToggleSourceMode` stores `{markdown, position}` as one atomic `editorHandoff` state (a position can never pair with a document it wasn't captured from — this replaced a separate snapshot + a doc-length runtime guard after the polish review). Each editor applies its `restorePosition` prop at view construction: `selection` into `EditorState.create`, `EditorViewConfig.scrollTo` with `scrollIntoView(anchor.from, {y: "start"})` (clipped to the state, so range-safe) for the immediate approximate position, then `view.focus()` and `holdScrollAnchor` for the exact one. The scroll anchor is the top block's doc range + fractional depth, restored via doc-offset proportionality so it survives block-granularity changes (see bugs.md 2026-08-12, mode-toggle snap).
- **URL**: https://github.com/bhendo/skriv/issues/65
- **Notes**: First attempt restored from an App-level `[sourceMode]` effect (the useToc child-before-parent pattern) and failed only in dev: StrictMode's simulated remount destroys and recreates the just-mounted view _after_ parent effects run, discarding anything dispatched into view #1 (see key_facts.md). Scroll restore anchors the top visible line, not a pixel offset — the modes render at different line heights, so the viewport shows the same content at the top but fits a different number of lines below it (the e2e asserts that invariant, not bottom-line visibility). `longDoc`/`headingLine` e2e helpers hoisted to `e2e/fixtures` (were duplicated with outline.spec). Toggle no longer calls `getMarkdown()` (reads `view.state.doc.toString()` via `useEditorView`); LivePreviewEditor's `lastSyncedRef` reference-equality sync is unaffected because the mounting instance sets it from the handoff string it was given.

### 2026-08-12 - #19: Outline tab in sidebar (TOC v2)

- **Status**: Completed on branch `feature/19-toc-sidebar-v2` (not yet merged)
- **Description**: TOC reimplemented post-pivot, replacing closed PR #66 with the Typora model: a Files/Outline tab bar in the existing sidebar (tab state in App, session-lifetime, unpersisted like sidebar visibility). New `ui/toc/extract.ts` — pure lezer parse with the tables.ts parser config, so the outline agrees with editor rendering (setext, closing-hash ATX, fences nested in lists all correct, unlike the old branch's regex). New `ui/hooks/useToc.ts` — extraction gated on outline-enabled, 200 ms debounce on keystrokes (via `handleChange`), immediate on open/Cmd+M/tab-enable; click-to-navigate dispatches selection + `scrollIntoView` (y:start, yMargin 50); scroll-spy listens on `view.scrollDOM` and probes a reading line 20% down the viewport with `lineBlockAtHeight`, bottom-of-scroll pins the last heading. `OutlinePanel.tsx` renders `.sidebar-item` buttons with per-level indent and `aria-current`. Cmd+Shift+L three-state toggle (hidden→show outline, files→switch, outline→hide) + View ▸ Toggle Outline menu item.
- **URL**: https://github.com/bhendo/skriv/issues/19
- **Notes**: No editor-component changes were needed: child effects run before parent effects, so App-level `[enabled, sourceMode]`-keyed effects always find the freshly built EditorView after a Cmd+M swap, and `onChange` (docChanged) already reaches App. Salvaged from the old branch: `TocHeading` shape, `headingsEqual`, indent formula, rAF scroll throttle, extraction test cases. Follow-ups: strip inline emphasis markers from outline text; tab/visibility persistence (existing deferred item); from the polish review — move the prose max-width from the editor containers to the content layer so `.cm-scroller` spans the full pane (scrollbar and wheel at the pane edge instead of the column edge; needs an answer for the source editor's gutter), and consider extracting headings from the editor's incremental `syntaxTree` instead of a standalone full parse if large-document typing jank ever shows up (trade-off: `ensureSyntaxTree` completeness vs the pure-function unit tests).

### 2026-08-11 - Triage: closed stale pre-pivot PRs #55 and #66

- **Status**: Completed
- **Description**: Both PRs predated the #68 editor pivot and targeted deleted code. PR #55 (robinsandborg, task-list rendering/marker editing) improved `ui/plugins/list-source/`, removed with the Milkdown path; closed with a note inviting a fresh issue/PR against the live-preview core (its `test-results/` gitignore change had already landed separately; its CLAUDE.md→AGENTS.md rename did not). PR #66 (TOC sidebar) was built for the dual PM/CM architecture; closed, issue #19 stays open. `feature/19-toc-sidebar` branch kept — `extract-cm.ts` and `TocSidebar.tsx` are reusable references for a post-pivot implementation, which also needs a design call on how a TOC coexists with the new file sidebar.

### 2026-08-11 - Native File menu + left sidebar (folder files & recents)

- **Status**: Completed on branch `feature/file-menu-and-sidebar` (not yet merged)
- **Description**: First native menu (`src-tauri/src/menu.rs`): App/File/Edit/View/Window submenus; File has New Window, Open…, Save, Save As…, Close Window; menu events route to the focused window via `emit_to` + window-scoped listeners (`ui/hooks/useMenuEvents.ts`). Accelerators are macOS-only (see key_facts.md for the verified interception order). Left sidebar (`ui/components/Sidebar.tsx`, Cmd+B / View menu / on-screen button toggle): markdown siblings of the open file (new `list_markdown_files` command) plus persistent recents (new `RecentsStore` in `src-tauri/src/recents.rs`, JSON at `app_config_dir()/recents.json`, recorded in `read_file`/`write_new_file`, broadcast `recents-changed` with the pruned list as payload). Sidebar clicks open in place with a Save / Don't Save / Cancel prompt (shared `ui/utils/unsavedChanges.ts`); a file already open elsewhere focuses that window (`focus_existing_window` → shared `focus_window_for_path`).
- **Notes**: Fixed three latent bugs along the way: (1) `watch_file` never updated `WindowState.file_path`, so in-place opens broke `find_by_path` dedupe and `find_blank`; (2) `useWindowClose` destroyed the window even when the save it awaited was cancelled/failed (data loss) — save handlers now return booleans; (3) window-targeted events were broadcast to every window (see bugs.md 2026-08-11). Follow-ups deliberately out of scope: directory watcher for live folder refresh (v1 refetches on path change/window focus), Open Recent submenu, sidebar visibility/width persistence, drag-drop. Deferred from the polish review (real but architectural): consolidate the open flow into one atomic `open_document` command — today "open in window" is assembled from focus_existing_window + read_file + watch_file, so a failed read with a successful watch can leave the path→window mapping claiming a file the window doesn't show, and recents treat every `read_file` (including reload-after-external-change) as a user open; also a single frontend shortcut registry shared by useKeyboardShortcuts/useMenuEvents with a parity check against menu.rs accelerator strings.

### 2026-08-10 - #68: Milkdown removal — live preview becomes the editor

- **Status**: Completed
- **Description**: Deleted the Milkdown/Crepe editor, all five `*-source` plugins, the PM search plugin, and the `@milkdown/*` + `codemirror` dependencies (~4,700 lines). Live preview is now the only WYSIWYG editor; Cmd+M raw source mode remains. Crepe's palette vendored to `ui/theme/colors.css` as `--skriv-color-*`; `useSearch` is CodeMirror-only; e2e suite rewritten against the live-preview editor. Added CM `placeholder()` ghost text (the old `?? PLACEHOLDER` fallback was dead code — `content` initializes to `""`).
- **URL**: https://github.com/bhendo/skriv/issues/68
- **Notes**: Behavior differences vs Crepe are recorded in ADR-003. Closed as resolved/obsolete: #8, #24, #31, #32, #37, #39, #50, #53, #59, #60.

### 2026-08-10 - #68: Live-preview feature migration

- **Status**: Completed (merged in PR #71)
- **Description**: Feature parity for the live-preview editor after the spike merged: mermaid diagrams (fold widget reusing the shared renderer/overlay), GFM table previews (pure source → DOM renderer via @lezer/markdown), Cmd+K clipboard link auto-fill (#56 parity), Cmd+E / Cmd+Alt+X shortcut aliases (#25 parity). Task lists and image folding come free from ProseMark defaults (relates #60). E2E suite for live-preview mode added.
- **URL**: https://github.com/bhendo/skriv/issues/68
- **Notes**: Not migrated (intentional, pending verdict): Crepe floating toolbar, slash commands, structured table editing. Local-file image resolution is not present in either editor; belongs with #3.

### 2026-08-10 - #68: Spike: CodeMirror 6 live-preview editor core (ProseMark)

- **Status**: Superseded — the spike passed evaluation; see the Milkdown-removal entry above
- **Description**: Flag-gated CodeMirror 6 + @prosemark/core live-preview editor mounted in the WYSIWYG slot (`VITE_LIVE_PREVIEW=1` or localStorage `skriv:live-preview=1`). Motivation: the ProseMirror `*-source` plugins fight the architecture (~half the frontend, most open bugs); CM6 live preview makes syntax reveal the default behavior. Evaluation criteria in `docs/plans/2026-08-10-live-preview-editor-spike-design.md`.
- **URL**: https://github.com/bhendo/skriv/issues/68
- **Notes**: `useSearch`'s `sourceMode` option renamed to `codeMirrorMode` (it selects the CodeMirror search path, now used by both source mode and live preview). ProseMark themes via `--pm-*` CSS variables, mapped to crepe variables in `skriv.css`.

### 2026-03-20 - #38: Bold text lost when unwrapping list item via marker deletion

- **Status**: Completed
- **Description**: Inline formatting lost during structural edits. Root cause was three interacting issues in the inline-source plugin (ENTER timing, input rule interference, backspace boundary handling).
- **URL**: https://github.com/bhendo/skriv/issues/38
- **Notes**: Fix in commit c23f547 on feature/phase-2-block-syntax-toggling

### 2026-03-22 - #41: Support mermaid diagrams

- **Status**: Completed
- **Description**: Render mermaid fenced code blocks as visual SVG diagrams in WYSIWYG mode. Custom `mermaid_block` ProseMirror node with NodeView toggling between rendered SVG and textarea editor. Theme mapped from `--crepe-color-*` CSS vars via mermaid's `themeVariables` API.
- **URL**: https://github.com/bhendo/skriv/issues/41
- **Notes**: Implemented on feature/41-mermaid-diagrams branch. Remark plugin intercepts mermaid code fences before Milkdown's code_block handler. New files in `ui/plugins/mermaid-block/`.

### 2026-03-20 - #39: Cannot exit source mode when inline_source is only content

- **Status**: Open
- **Description**: When inline_source fills the entire paragraph, there's no clickable area outside the node to trigger LEAVE. Enter key doesn't exit source mode.
- **URL**: https://github.com/bhendo/skriv/issues/39
