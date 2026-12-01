# Bug Log

Recurring bugs, root causes, and solutions. Focus on what was learned.

## Entries

### 2026-12-01 - CI red on every PR after Node 26 LTS and Ubuntu 26.04 runners (#102)

- **Issue**: Every pull request failed Test UI and Test E2E regardless of its change (first seen on #101). Test UI: 13 `localStorage` tests (`useAutoSave`, `autoSavePref`) threw `TypeError: Cannot read properties of undefined (reading 'clear')`, with `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`. Test E2E: `Playwright does not support chromium on ubuntu26.04-x64` at browser install
- **Root Cause**: CI (`node-version: lts/*`, `runs-on: ubuntu-latest`) and `.mise.toml` (`node = "lts"`) float, and both moved after the last green run: LTS became Node 26, whose built-in `localStorage` global is undefined without `--localstorage-file` and shadowed jsdom's under Vitest 4.1.2 / jsdom 29; `ubuntu-latest` became 26.04, which Playwright 1.58.2's browser registry doesn't know
- **Solution**: Bumped the test toolchain: `vitest` 5.1.2, `jsdom` 31.0.1, `@playwright/test` 1.65.1 (registry includes `ubuntu26.04-x64`). No environment overrides
- **Prevention**: When CI goes red on unrelated changes, check toolchain drift first (Node LTS rollover each October, `ubuntu-latest` image moves). Prefer bumping test deps over `NODE_OPTIONS` flags or pinning old runtimes. Locally, `make test-e2e` needs `pnpm exec playwright install chromium` after any Playwright bump

### 2026-08-13 - Flaky Test UI: list-indent command saw an empty syntax tree on a cold CI runner (#92)

- **Issue**: `list-indent.test.ts › nests a middle item under its previous sibling` failed on CI (run 31722605090, PR #91 — a branch touching nothing list-related) with `indentListItem` returning false; same test green locally every run and on CI that morning. Only the file's FIRST test failed.
- **Root Cause**: The harness built a headless `EditorState` and immediately ran the command, but `ui/live-preview/list-indent.ts` reads `syntaxTree(state)`, which returns only what the initial parse's time budget covered. On a cold, CPU-starved runner the budget can expire before even a 31-char doc parses — the lezer modules are still JIT-compiling during the file's first test, which is why later tests passed — so `resolveInner` found no list nodes and the command bailed.
- **Solution**: `makeState` now calls `ensureSyntaxTree(state, doc.length, 5000)` after `EditorState.create`, forcing a complete parse before the command runs (fixed with #92).
- **Prevention**: Any headless-state test whose subject reads `syntaxTree(state)` must `ensureSyntaxTree` first — assertions should exercise command semantics, not parse scheduling. `syntaxTree()` is budget-limited everywhere, including tiny docs.

### 2026-08-13 - Mermaid diagram's natural width inflated the editor content plane (#83)

- **Issue**: With one wide flowchart in a document, every mermaid diagram rendered pushed off the right window edge: the wide one hung past the pane at ~1:1 scale instead of fitting to width, and a small sequence diagram sat centered in an oversized box. Measured: both `.mermaid-svg-container`s at 1327.3px in a ~1030px pane (the flowchart SVG's width attribute plus 2px border)
- **Root Cause**: Pan/zoom fit-to-width is a CSS transform on `.mermaid-svg-wrapper`, and transforms are visual only — the in-flow wrapper kept the SVG's natural layout width (~1325px is easy with the flowchart config `nodeSpacing: 120, rankSpacing: 160, useMaxWidth: false`), inflating `.cm-content`, a flex item with `min-width: auto`. Knock-on: `attachPanZoom` computes `scale = min(containerWidth / svgWidth, 1)` against the already-inflated container, yielding ~0.9998, so the wide diagram never scaled down and centering offsets were computed against the oversized box
- **Solution**: Take the wrapper out of flow while it hosts an SVG: `.mermaid-svg-wrapper.has-diagram { position: absolute; top: 0; left: 0 }`, class toggled from `render()` in `ui/mermaid/surface.ts`. Out of flow the wrapper shrink-wraps the SVG, so `svgEl.getBoundingClientRect()` still measures natural size for the scale math while `svgContainer.clientWidth` becomes the true pane width. Placeholder/error states drop the class (and the stale explicit container height a previous diagram set) so they stay in flow and keep growing the container past its 60px min-height
- **Prevention**: A CSS transform never changes layout size — any transform-scaled child rendered inside CodeMirror content must be out of flow or width-constrained, because `.cm-content` inherits the widest child's natural width. E2e regression guards both invariants: `.cm-scroller` scrollWidth ≤ clientWidth, and the transformed SVG's bounding rect contained in its container's

### 2026-08-12 - Mode-toggle scroll restore snapped to block starts (worst with large tables)

- **Issue**: After the #65 position restore landed, toggling source → live preview rendered "a bit off": the viewport jumped to the top of whatever block was at the viewport top, most visibly snapping to the start of a large table the user had scrolled partway past. Cursor position was correct.
- **Root Cause**: The capture stored only the top block's start offset and restored with `scrollIntoView(pos, {y:"start"})`, discarding the partial scroll into that block. Block granularity differs across modes — a table is many raw lines in source but ONE fold-widget block in live preview — so the lost offset could be nearly the whole table height. CodeMirror's own `scrollSnapshot()` has the same flaw for this case (it anchors line + pixel offset; the line resolves to the whole widget block). A first fix that applied the captured block's height-fraction to the target block was still wrong in the row→widget direction (sub-row fraction applied to the whole widget); the e2e round-trip caught it landing at row 3 instead of ~11.
- **Solution**: `ScrollAnchor` = top block's doc range + fractional depth. Restore reduces it to a virtual doc position (`from + frac * (to - from)`) and places that position proportionally by doc offset within whatever block contains it in the target view (`anchorScrollTop` in `ui/utils/editorPosition.ts`); `holdScrollAnchor` re-applies it over a few frames while fold widgets materialize, cancelling on user input or unmount.
- **Prevention**: Any scroll save/restore across the two editors must be granularity-proof: never anchor a bare document position when the range around it can collapse into (or expand out of) a single fold-widget block. Doc-offset proportionality is the workable approximation (uniform table rows map row N → row N).

### 2026-08-12 - Double scrollbar over the editor pane

- **Issue**: Two nested scrollbars on the content area (fullscreen or not, unrelated to the sidebar): the inner one scrolls the document, the outer one scrolls the editor box itself by ~40px
- **Root Cause**: `.source-editor`/`.live-preview-editor` had `height: 100%` plus `padding: 20px 60px` under default `content-box` sizing, so the editor box was exactly 40px (the vertical padding) taller than its pane; the wrapper div's `overflow: auto` then grew a second scrollbar over CodeMirror's own `.cm-scroller`. Pre-existing on main, surfaced during #19 testing. Measured before fixing: wrapper scrollHeight 760 vs clientHeight 720
- **Solution**: `box-sizing: border-box` on the editor containers, with `max-width: calc(var(--skriv-editor-max-width) + 2 * var(--skriv-editor-padding-x))` compensating so the prose column keeps its width (the padding var split into `-x`/`-y` components); the wrapper is now `overflow: hidden`
- **Prevention**: `.cm-scroller` is the only intended scroll container (key_facts.md). Any ancestor with `overflow: auto` that gains a few px of overflow will silently stack a second scrollbar — keep editor ancestors `overflow: hidden`, and remember `height: 100%` + padding needs `border-box`

### 2026-08-11 - Window-targeted Tauri events delivered to every window

- **Issue**: With multiple windows open, a file-association/CLI open loaded the file into every window, not just the blank one ("file-opened"); the same broadcast pattern would have made a File > Save menu item save all windows and quit-requested fire N times per window
- **Root Cause**: Two independent halves both broadcast. (1) `WebviewWindow::emit`/`AppHandle::emit` broadcast to all targets — per-window delivery needs `emit_to(label, ...)`. (2) A frontend global `listen()` from `@tauri-apps/api/event` registers with target `Any` and receives every event **regardless of the Rust-side emit target** — so `emit_to` alone changes nothing observable. The pre-existing `file-changed` flow (emit_to + global listen) only appeared correct because its handler re-opens the window's own path and ignores the payload
- **Solution**: Pair both halves for every window-targeted event (`file-opened`, `file-changed`, `quit-requested`, `menu-*`): Rust emits via `app.emit_to(label, ...)`, frontend listens via `getCurrentWindow().listen(...)`. Deliberately broadcast events (`recents-changed`) keep plain `emit` + global `listen`
- **Prevention**: In multi-window code, never use `win.emit(...)` expecting per-window delivery, and never use global `listen()` for an event that is per-window; verified end-to-end by opening files via CLI single-instance forwarding with three windows open

### 2026-03-20 - Inline formatting lost during structural edits (#38)

- **Issue**: Bold/italic/code text lost formatting when: (a) typing `**text**` triggered input rules that flashed source mode, (b) backspace joining paragraphs destroyed the inline_source node, (c) editing markers inside inline_source had asterisks stripped by Milkdown input rules
- **Root Cause**: Three interacting issues — ProseMirror DOM observer fires selection-only transactions after input rules (triggering ENTER), input rules pattern-match inside inline_source nodes (stripping markers), and backspace at node boundaries leaks raw syntax as plain text
- **Solution**: (1) `suppressEnter` flag set on doc changes, cleared on mousedown/nav keys; (2) `handleTextInput` bypasses input rules inside inline_source; (3) Backspace at start of inline_source exits source mode first, then lets join proceed; (4) Strict LEAVE boundary check (`>` / `<`)
- **Prevention**: When adding inline editing nodes, always handle text input to bypass input rules, intercept structural keys (Backspace/Delete/Enter) at node boundaries, and never trust that appendTransaction timing matches user intent

### 2026-03-20 - Milkdown input rules fire inside inline_source nodes

- **Issue**: Typing `*` inside an inline_source to restore `**bold**` caused Milkdown's input rules to match the pattern and apply marks. Since inline_source has `marks:""`, the marks were stripped, leaving just "bold" with all asterisks gone.
- **Root Cause**: ProseMirror input rules don't check the parent node's mark constraints — they pattern-match on text content regardless
- **Solution**: `handleTextInput` prop intercepts typing inside inline_source and dispatches `insertText` directly, bypassing input rules
- **Prevention**: Any node with `marks:""` that contains user-editable text resembling markdown syntax needs input rule bypass
