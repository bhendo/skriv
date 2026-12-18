# Architectural Decisions

Newest first; number each one after the highest. When a later ADR replaces one, leave its text and add that to its heading: `(YYYY-MM-DD, superseded by ADR-NNN)`.

## Entries

### ADR-011: Files is a tree under a sticky root (2026-12-18)

**Context:**

- Files listed one folder at a time (ADR-010). Every hop replaced the whole list, so moving up and down lost the place, and two folders were never in view together (#185)
- Skriv has no workspace: a window holds one document, opened from Finder, a dialog or the command line. ADR-010 turned down a base folder as a ceiling
- Typora shows the folder of a file opened on its own as its tree's root. Obsidian, VS Code and Zed root their tree at a vault or an opened folder
- Listing is one folder per request, and an S3 folder costs up to ten requests (ADR-009)

**Decision:**

- Files is a tree (`ui/files/tree.ts`, `useFileTree`, `FileTree`): folders open in place, each one's sub-folders and then its markdown files beneath it. This replaces ADR-010's one folder at a time
- The root is sticky. It starts at the open document's folder and stays while documents at or beneath it open, the tree opening the folders down to each. It moves when the user moves it up a folder, or when a document outside it opens: the root is then that document's folder
- There is still no ceiling (ADR-010): the root moves up to the disk root, or to a bucket's root. It moves only once the folder above has listed, so the tree always has something to show: a folder above that can't be listed (an S3 policy that allows a prefix and not the bucket's root) leaves the tree where it is and says why
- The folders left open are remembered when the root moves, so a folder the tree comes back to opens as it was
- The tree's state is held in `App`, above the panel. Closing Files, and a floating Files closing on every open, lose none of it. It is not stored: a new window starts at its document's folder
- A folder is listed when it comes into view and each time it is opened, by a press or by the tree moving to show the document. Folders list independently, and one that fails shows its error on its own row
- No directory watcher, as before. The local folders in view are listed again when the window regains focus and when Files opens. S3 folders are not, since each costs requests: they wait for Refresh, or for being opened again
- The document's folder is asked for only when the tree doesn't already hold a listing with the document in it. A file opened from the tree, and Files opening again, place the tree from what it has
- `FolderListing` carries `ancestors`, the folders above nearest first, in place of `parent`. From one listing the page knows whether a document sits under the root and which folders lie between, without taking a location apart and without walking up a request at a time

**Consequences:**

- Opening a file outside the root moves the tree. A recent file from another project does this; what was open under the old root comes back if the tree returns there
- An S3 folder in the tree can be stale until Refresh. ADR-010's refetch of the folder shown, on every focus, is gone for S3
- A document deep under the root lists each folder down to it, all at once
- Left out: an Open Folder workspace, storing the tree across restarts, hiding folders (`.git` and `node_modules` show like any folder), and creating, renaming or deleting from the tree. Keyboard navigation is #186; recent files move to Open Quickly in #187

### ADR-010: Files browses folders; the page may list any folder (2026-12-18)

**Context:**

- The Files panel listed only the markdown files beside the open document. Its folder came from the document, so a sub-folder or a sibling folder was a dialog away, and a dialog opens the file in a new window (#183)
- `list_markdown_files` took only an open markdown file and listed beside it (ADR-005): the page could name a folder only through a markdown file it already knew
- Open from S3 already listed any `s3://bucket/prefix/` and walked up to the bucket list (ADR-009)
- A base folder as a ceiling was considered: the folder of the first file opened would bound the list. That leaves a sibling folder unreachable and needs a rule for a file opened from a sub-folder, which would otherwise move the ceiling down. It also limits nothing, since the page can open any `.md` by path and each open would move the base

**Decision:**

- The panel shows one folder at a time (`FolderList`: Up, sub-folders, markdown files). It starts in the document's folder and returns there whenever the window's document changes; a folder click moves the list, never the document. Amended 2026-12-18 (#185): the panel is a tree now (ADR-011); `FolderList` remains in Open from S3
- No ceiling: Up leads to the disk root locally and to a bucket's root in S3. The bucket list and the profile stay in Open from S3
- Two commands serve both stores, dispatching on the `s3://` prefix as ADR-009 does: `list_document_folder(path)` lists where a document sits, and `list_folder(location)` lists any folder. Each returns a `FolderListing` (`src-tauri/src/folder.rs`) that carries its own `location`, `name` and `ancestors` (`parent` until #185), so the page moves between folders without path arithmetic of its own
- Every local sub-folder shows, dot-folders included (ADR-005); symlinks are left out

**Consequences:**

- Trust boundary: the page can now enumerate folder names and markdown file names anywhere the user can read. What it can read is unchanged: only `.md`/`.markdown` files open, and a listing never adds to the asset scope (only opening a document does, non-recursively)
- A markdown file directly at the disk root now lists but still won't open (ADR-005's asset-scope rule)
- No directory watcher: the folder shown is listed again when the window regains focus, which for an S3 folder is one listing's requests per focus (one per 1000 keys, up to ten). Amended 2026-12-18 (#185): only local folders are, since the tree shows several (ADR-011)
- Left out: an Open Folder workspace, and filtering which folders show (`.git` and `node_modules` appear like any folder)

### ADR-009: Documents can live in S3, read-only first (2026-12-18)

**Context:**

- Skriv opened only local `.md` files, and everything was keyed on a canonical local path: `ValidatedPath` in every command, the window→file mapping, a `notify` watcher per window, the asset scope, recents pruned with `exists()`, and the system file dialogs (#180)
- Markdown kept in S3 buckets had to be downloaded to read. Saving back needs conflict handling, since S3 has no locks and auto-save writes every second of quiet; that is split out to #181
- Credentials vary: SSO, profiles, env. An app launched from Finder doesn't inherit the shell's environment, so `AWS_PROFILE` never reaches it

**Decision:**

- A window's document is a `DocId` (`src-tauri/src/doc_id.rs`): `Local(canonical path)` or `S3(S3Uri)`. The page keeps passing one string, and S3 documents are `s3://bucket/key.md`. Commands keep their `path: String` signatures and dispatch on the prefix; the local branch is unchanged
- S3 goes through the AWS SDK for Rust (`aws-config`, `aws-sdk-s3`, Apache-2.0) with the default credential chain, for a profile picked in the app and stored in `app_config_dir()/s3.json`. Requests go to each bucket's own region, found with HeadBucket
- An S3 document is read-only: the editor refuses changes, saving does nothing, and Save As writes an editable local copy
- Remote changes are found by polling the object's ETag every 30 s (`S3Poll`), which emits the `file-changed` event the file watcher sends
- File › Open from S3… is an in-app browser (`S3OpenDialog`), since the system dialogs can't show S3. The Files panel lists an S3 document's prefix through the same command as a local folder. Amended 2026-12-18 (#183): that command is `list_document_folder`, and the panel browses prefixes up to the bucket's root (ADR-010)

**Consequences:**

- Trust boundary: S3 keys pass the same markdown extension allowlist as local paths, and S3 never adds to the asset scope. Beyond that, the user's IAM permissions are the limit: a compromised renderer could read any `.md` object their credentials reach, as it could any local `.md` file
- S3 calls are async on Tauri's tokio runtime and never go through `blocking_io`; no lock is held across an await
- A change in S3 is seen up to 30 s late, and polling costs one HEAD request per open S3 window every 30 s
- The release binary grows by the SDK and its TLS stack (aws-lc-rs); the PR for #180 records the sizes. `sigv4a` is off (only multi-region access points need it)
- `DocId` leaves room for other stores; CLI and Finder opens stay local-only, and custom endpoints are only what aws-config reads from a profile (`endpoint_url`), untested

### ADR-008: Merge pull requests with merge commits; main only changes through PRs (2026-12-04)

**Context:**

- PRs were merged with GitHub's "Rebase and merge", which rewrites every commit (new committer date, so a new SHA) even when the branch could fast-forward. Git couldn't tell a merged branch was merged: worktree removal and `git branch -d` warned about unmerged commits, and only 7 of 48 local branches counted as merged (#153)
- Squash merges rewrite SHAs too, and `git cherry` can't match a squashed commit to the branch's commits
- GitHub's web UI has no fast-forward merge. Pushing a branch to `main` fast-forwards it, but a ruleset requiring PRs would then need a bypass for the maintainer, and agents push with the maintainer's credentials, so the rule would stop nothing. One commit (9dbd505) had already reached `main` without a PR
- 35 of the last 40 PRs had two or more commits (usually the change plus its `docs(project-notes)` log). Rebased onto `main`, nothing marked where one PR ended and the next began

**Decision:**

- Merge commits are the only merge method in the repo settings. A merge commit takes the PR title as its subject and the PR body as its message; GitHub deletes the head branch on merge
- Ruleset `Protect main` on the default branch, with no bypass actors: a change needs a pull request merged with a merge commit, and force pushes and deletion are blocked. No approving review is required, since there is one maintainer
- Branches stay linear: rebase onto `origin/main`, never merge `main` into them, so each PR is one short loop off a straight first-parent line

**Consequences:**

- `main` holds the same commits as the PR branch, so `git branch -d`, `git branch --merged`, and worktree removal treat merged branches as merged
- `git log --first-parent main` lists one commit per PR, `git revert -m1 <merge>` undoes a whole PR, and `git bisect --first-parent` visits only states that were the tip of `main`
- Costs: one extra commit per PR; plain `git log` interleaves branch commits by date, and GitHub's commit list for `main` shows them flat
- As with rebase-merge, the merged result is not tested before it lands when `main` moved after the PR's last CI run; CI's push run on `main` (ADR-006) catches it afterwards
- Nothing reaches `main` without a PR, project notes and agent work included. Loosening that means editing the ruleset in the repo settings, not adding a bypass

### ADR-007: App windows never navigate; the page opens links (2026-12-03)

**Context:**

- A mermaid `click X href` node renders as an SVG `<a>`; clicking it navigated the whole webview to the link, replacing the editor along with unsaved edits (#129). Mermaid's `strict` mode keeps sanitized hrefs and drops `_blank`; `sandbox` forces `_top`, which navigates the app itself
- Links open on Mod-click only, through the opener plugin (#127); a plain click edits
- The e2e suite runs the frontend in a plain browser, so Rust-only behavior is invisible to it

**Decision:**

- Two layers. Rust (`src-tauri/src/navigation.rs`, installed in `build_window`): `on_navigation` allows only the app's own page and `on_new_window` always denies, so no link or library can replace the editor or open a stray webview. Rust opens nothing
- The page decides what opens: editor links (`ui/live-preview/open-link.ts`), table links, and diagram links (`ui/mermaid/links.ts`) cancel the click and call `openExternalUrl` (`ui/utils/openExternal.ts`) on Mod-click

**Consequences:**

- Neither layer is redundant: without the page guard a plain click on a diagram link would be silently cancelled (and the diagram would still switch to editing); without the Rust guard any unguarded link would replace the app
- A link the page doesn't handle does nothing rather than opening, so new clickable content needs a page-side Mod-click handler
- The app-page check mirrors Tauri's private `Webview::is_local_url`; revisit it on Tauri upgrades or if a custom protocol starts serving pages

### ADR-006: Stable Rust with a shared Cargo build dir (2026-12-01)

**Context:**

- 6b83d62 (2026-03) switched the toolchain to nightly to share compiled dependencies across worktrees via `build-dir` plus `[unstable] build-dir-new-layout` (#113)
- `build-dir` is stable (Cargo 1.98 resolves `{cargo-cache-home}` templates without `-Z`); only the new layout still needs nightly
- A floating `nightly` in `.mise.toml` invalidated every compiled dependency each day a new nightly landed: the shared dir grew to 4.2 GB with 14 copies of the build, undoing the cache it was meant to provide, and CI fmt/clippy followed nightly drift
- In CI the moved build dir defeated `Swatinem/rust-cache`, which only saves `target/`: every run recompiled ~368 crates despite a full cache hit

**Decision:**

- Back to stable Rust (`.mise.toml`, CI); keep `build-dir = "{cargo-cache-home}/build/skriv"` for cross-worktree sharing
- CI sets `CARGO_BUILD_BUILD_DIR` to `src-tauri/target` so rust-cache caches compiled dependencies; caches are saved only from `main` (CI now also runs on pushes to `main`) so every PR starts from a warm, shared cache. The unused `sccache-action` (no `RUSTC_WRAPPER`) is gone

**Consequences:**

- The toolchain moves every six weeks instead of daily; each stable bump is one full dependency rebuild locally and in CI
- `stable` floats like Node's `lts`: CI installs the newest stable each run, while a local `stable` only moves on `rustup update`, so CI clippy can be a release ahead of local `make check` (when CI fails on an untouched lint, update locally first). Pinning an exact version in `.mise.toml` and CI is the fallback if that bites
- Shared build-dir costs: each toolchain change leaves a dead copy behind until `cargo clean`; deleting a worktree frees nothing; `cargo clean` / `make clean` in any worktree wipes the cache for all of them; Cargo locks the build dir, so concurrent builds in different worktrees queue
- Nightly-only Cargo features need a new ADR before they come back

### ADR-005: Remove the sensitive-directory blocklist (2026-08-14)

**Context:**

- Since the original security pass, `scope.rs` rejected any path containing a `.ssh`, `.gnupg`, `.aws`, `.config`, or `.kube` component, on open, save-as, and the sidebar listing (#96)
- The blocklist fired on markdown the user explicitly chose to open — `.config` in particular holds real notes and READMEs — which defeats the purpose of a markdown editor
- The protection was largely redundant: `ValidatedPath` restricts all file I/O to `.md`/`.markdown`, so the app can never read key material regardless of directory

**Decision:**

- Delete `SENSITIVE_DIRS`, `is_inside_sensitive_dir`, and the `forbid_directory` defense-in-depth loop
- Directory policy now lives only where it has a rationale: `authorize_scope_dir` (private to `scope.rs`) canonicalizes and refuses the filesystem root before asset-scope expansion, because allowing `/` even non-recursively would expose every root-level file to the webview. The sidebar listing (`list_markdown_files`) no longer routes through directory policy at all — it lists the already-canonical parent of the validated open file. Amended 2026-12-18 (#183): that listing is `list_document_folder` now, and `list_folder` lists any folder the page names (ADR-010); neither touches the asset scope
- Keep the markdown extension allowlist and the empty-by-default, non-recursive, per-opened-file asset-protocol scope — those remain the actual security boundary

**Consequences:**

- Any markdown anywhere now opens, with one edge exception: a file directly at the filesystem root (e.g. `/notes.md`) still fails, per the asset-scope rationale above
- Accepted residual risk: opening a markdown file inside a secrets directory adds that directory (non-recursively) to the webview's asset scope, exposing sibling files to the renderer. This requires the user to deliberately open such a file, and a markdown editor second-guessing that choice was judged worse than the exposure

### ADR-004: React search bar over the @codemirror/search panel (2026-08-12)

**Context:**

- #23 (find and replace) built on the existing custom React `SearchBar`, which drives CodeMirror through the query API (`setSearchQuery`, `findNext`, `replaceNext`, `replaceAll`) with `searchKeymap` deliberately excluded from both editors
- `@codemirror/search` ships a complete find/replace panel, but it renders its own DOM inside the editor and its match highlighter only draws while that panel is open — so a custom bar gets no highlighting for free
- All other Skriv chrome (sidebar, banners, prompts) is React; a CM panel would be the one non-React surface and would need CM-theme styling to match

**Decision:**

- Keep the React `SearchBar` as the only search UI; `useSearch` owns the query text and mediates commands and match counts, the bar owns transient UI state (replace text, row visibility). Amended 2026-12-02 (#115): the bar used to keep its own copy of the query text, seeded once on mount, which went stale on re-open. CodeMirror's search state is still a second copy that is lost when the view is rebuilt (source-mode toggle) or the document replaced (open/reload); #124 tracks re-applying it
- Ship a custom `searchHighlight` ViewPlugin for viewport match highlighting, bundled with `search()` as the single `searchExtensions` export (`ui/utils/searchHighlight.ts`) so an editor cannot wire one without the other
- Use custom `.skriv-search-match` classes rather than reusing `.cm-searchMatch`: CM injects its base theme at runtime, so restyling the stock classes is a specificity contest; the one interaction rule that matters (no selection-match tint inside a search match) is mirrored in skriv.css

**Consequences:**

- Match semantics changes (regex, whole-word) must touch both `countMatches` in `useSearch` and `searchHighlight` — they walk the same query API but independently
- The counter's `activeIndex` means "next match from the cursor", so navigation recounts the document; fine at Skriv document sizes, revisit only if it ever shows up in profiling
- Search shortcuts live in `useKeyboardShortcuts` (platform seam in `ui/utils/platform.ts`); menu accelerators remain macOS-only hints. The tooltip/menu/hook chord triplication this ADR noted was resolved by the #78 shared registry (`ui/utils/shortcuts.ts`)

### ADR-003: Editor core pivot to CodeMirror 6 live preview (2026-08-10)

**Context:**

- The product goal is Typora-style editing: syntax appears when the cursor enters an element, renders away when it leaves
- The original Milkdown Crepe (ProseMirror) implementation required ~2,600 lines of `*-source` plugins that synthesized markdown syntax into special nodes and swapped them under the cursor (see ADR-001/002); essentially every open bug traced to that machinery or the WYSIWYG↔source mode split
- In a CodeMirror 6 architecture the buffer is the markdown source, so syntax reveal is decoration removal and saves are lossless by construction

**Decision:**

- Replace the editor core with CodeMirror 6 + `@prosemark/core` (MIT), the model used by Obsidian Live Preview and writer-computer
- Custom fold widgets (mermaid, GFM tables) via ProseMark's `foldableSyntaxFacet`; editor-agnostic mermaid core in `ui/mermaid/`
- Vendor the Crepe color palette into `ui/theme/colors.css` (`--skriv-color-*`) so theming survives the dependency removal
- Keep the raw source mode (Cmd+M then, Cmd+/ since #157) as a separate CodeMirror instance

**Consequences:**

- Issues #8, #24, #31, #32, #37, #39, #50, #53, #59, #60 are resolved or obsolete; ADR-001/002 describe deleted code
- Feature differences vs Crepe: no floating toolbar or slash commands (keyboard-first), no structured table editing (preview + raw pipe editing), emphasis toggles produce `_underscore_` style, no Cmd+/ commenting inside mermaid fences
- `@prosemark/core` is 0.0.x — pin-and-verify on upgrades; the keymap aliases fail loudly via unit test if upstream renames bindings

### ADR-001: Inline source mode via ProseMirror node replacement (2026-03-20, superseded by ADR-003)

**Context:**
- Need Typora-style inline syntax toggling: click on bold text, see `**bold**` with editable markers, click away to render
- ProseMirror doesn't natively support this pattern

**Decision:**
- Replace marked text with an `inline_source` node (inline, content: "text*", marks: "") on cursor entry
- Parse raw text back to marks on cursor exit
- At most one inline_source exists at a time

**Consequences:**
- The node is fragile — any document mutation (Enter, Backspace, input rules, structural lifts) can corrupt or destroy it
- Requires explicit handling for: text input (bypass input rules), backspace at boundaries (exit source mode first), Enter inside the node (#39)
- appendTransaction timing is tricky — ProseMirror's DOM observer fires selection-only transactions after doc changes that can falsely trigger ENTER

### ADR-002: suppressEnter flag for ENTER timing (2026-03-20, superseded by ADR-003)

**Context:**
- ENTER fires on any selection-only transaction where cursor is adjacent to a supported mark
- ProseMirror's DOM observer fires selection-only transactions after input-rule conversions
- `docChanged` guard alone doesn't work — the observer transactions are genuinely selection-only

**Decision:**
- Use a closure-level `suppressEnter` flag set on any doc change
- Clear only on deliberate user interaction: mousedown or navigation keys (arrows, Home/End, PageUp/Down)
- Pass to `handleInlineSourceTransition` as an additional parameter

**Alternatives Considered:**
- `docChanged` guard only → Rejected: DOM observer transactions have docChanged=false
- Transaction meta flags → Rejected: can't tag transactions from liftListItem or input rules
- Time-based debounce → Rejected: fragile and unreliable
- Plugin state tracking → Rejected: state clears too early in apply()

**Consequences:**
- Correctly prevents source mode flash after typing `**text**`
- Breaks ENTER-LEAVE cycles
- Requires mousedown/keydown handlers to clear the flag for intentional navigation
