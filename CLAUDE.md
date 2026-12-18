# Skriv

Typora-style live-preview markdown editor built with Tauri, React, and CodeMirror 6.

## Tech Stack

- **Tauri v2** — desktop shell (Rust backend)
- **React 19** with TypeScript — frontend
- **CodeMirror 6 + ProseMark** (`@prosemark/core`) — live-preview editor: the document is the markdown source; syntax marks hide/fold via decorations when the cursor is outside (Obsidian Live Preview model)
- **Vite** — frontend build tool
- **Rust stable** — backend (notify v8, tauri-plugin-dialog, aws-sdk-s3)
- **Shared Cargo build dir** — `src-tauri/.cargo/config.toml` sets `build-dir` so every worktree reuses compiled dependencies (ADR-006)
- **pnpm** — fast, disk-efficient package manager (content-addressable store, hard-linked `node_modules`). `pnpm-workspace.yaml` sets `verifyDepsBeforeRun: install`, so any `pnpm` command reinstalls stale `node_modules` first (#147)
- **mise** — dev dependency management (Node, Rust, pnpm channels in `.mise.toml`; they float on `lts`/`latest`/`stable`, and CI tracks the same channels)

## Directory Structure

```
src-tauri/          # Rust/Tauri desktop shell (Tauri desktop shell (Rust backend))
ui/               # React frontend source (was src/)
docs/plans/       # Design docs for designs still in the code
```

- `src-tauri/` contains all Rust code, `tauri.conf.json`, and `capabilities/`
- `ui/` contains all React components, hooks, theme CSS, and `index.html`
- Frontend config (`package.json`, `vite.config.ts`, `tsconfig.json`) stays at root

## Key Architecture Decisions

- **CodeMirror 6 live preview, not a rich-text tree** (ADR-003 in `docs/project_notes/decisions.md`) — the buffer IS the markdown source, so Typora-style syntax reveal is decoration removal, saves are lossless, and there is no WYSIWYG↔source serialization. The previous Milkdown/ProseMirror editor was removed in #68; custom fold widgets (mermaid, tables) live in `ui/live-preview/`, the editor-agnostic mermaid core in `ui/mermaid/`
- **ValidatedPath** (`src-tauri/src/validated_path.rs`) — all file I/O commands validate and canonicalize paths, restricting to `.md`/`.markdown` files only
- **Documents can live in S3** (ADR-009) — a window's document is a `DocId` (`src-tauri/src/doc_id.rs`): a local path or `s3://bucket/key.md`. S3 documents are read-only for now (#181), opened through File › Open from S3…, and polled for changes
- **Files is a tree** (ADR-011, ADR-010) — the Files panel shows folders that open in place under a root that starts at the open file's folder (`ui/files/tree.ts`, `useFileTree`). Each folder, local or S3, is listed through `list_document_folder` and `list_folder` (`src-tauri/src/folder.rs`). The page may list any folder, but a listing is names only and never adds to the asset scope
- **Dynamic asset scoping** (`src-tauri/src/scope.rs`) — asset protocol scope starts empty; the parent directory of each opened file is added non-recursively (ADR-005 removed the former sensitive-dir blocklist)
- **Windows never navigate** (ADR-007) — `src-tauri/src/navigation.rs` cancels any navigation off the app's own page and every `window.open`; the page opens links itself on Mod-click via `openExternalUrl`
- **File I/O off the main thread** (#119) — commands that touch the disk run their work through `blocking_io()` in `src-tauri/src/commands.rs`; `useFile` issues a window's document commands one at a time, since the backend no longer orders them
- **Self-write suppression** in file watcher — prevents save from triggering spurious "reload?" prompts

## Commands

```bash
make setup          # install all dependencies (run once after clone)
make dev            # run the app with hot reload
make build          # create a distributable binary

make check          # run all checks (format, lint, test)
make test           # run all tests
make lint           # run all linters
make format         # auto-format all code

# Granular targets (also used by CI)
make test-ui  # pnpm test (Vitest)
make test-tauri        # cargo test
make test-e2e          # pnpm test:e2e (Playwright, requires dev server)
make typecheck-ui      # tsc --noEmit
make lint-ui  # ESLint
make lint-tauri        # cargo clippy
make format-ui # Prettier
make format-tauri      # cargo fmt
```

<!-- dev-workflow:begin. /dev-workflow:adopt rewrites this block from the plugin, so change it there (github.com/bhendo/claude-plugins, plugins/dev-workflow). This project's own rules go in "Workflow Specifics" after the block. -->

## Delivery Workflow

This repo follows the [dev-workflow](https://github.com/bhendo/claude-plugins/tree/main/plugins/dev-workflow) delivery loop. Where the plugin is installed, `/dev-workflow:deliver` runs it; the rules below hold either way.

- Every change, however small, goes through the loop: file a GitHub issue (`gh issue create`), branch from `origin/main` in a worktree, implement with regression tests, bring the project notes up to date, simplify what changed (`/simplify`), pass the gate (see Workflow Specifics), open a PR that references the issue, and wait for review. Never merge a PR yourself
- Never commit to `main`. PRs merge with a merge commit, the only method the repo allows; the PR title becomes the commit's subject and the PR body its message. The `Protect main` ruleset rejects every direct push, with no bypass, so all changes, project notes included, go through a PR
- The PR body is the record of the change, and the only one: what changed and why, what was decided or left out, and how it was tested. There is no work log to keep beside it
- Branch names: `<type>/<issue-number>-<short-description>`, where type is `feature`, `bug`, `chore`, `refactor`, `docs`, etc. (e.g. `feature/42-add-dark-mode`, `bug/15-fix-save-crash`)
- One worktree per task: `claude -w <name>` (or EnterWorktree) checks out `origin/main` in `.claude/worktrees/<name>` on a `worktree-<name>` branch. Rename it to the convention with `git branch -m`
- Keep a branch current by rebasing onto `origin/main` and pushing with `--force-with-lease`; never merge `main` into a branch. `git log --first-parent main` then reads one commit per PR, and merged branches stay ancestors of `main`, so `git branch -d` and worktree removal see them as merged
- Commit subjects: `<type>: <what changed> (#<issue>)` with `feat`, `fix`, `test`, `refactor`, `docs` or `chore`
- Design docs live in `docs/plans/` and are committed. Implementation plans are working documents: never commit them

## Project Memory

`docs/project_notes/` holds what a session can't read off the code, so the next one doesn't relearn it:

- **decisions.md**: ADRs with context and trade-offs. Check it before proposing an architectural change; if a proposal conflicts with an ADR, say so and why the decision should change
- **key_facts.md**: configuration, internals and gotchas. Check it when debugging, and add what took effort to find out, including the lesson of a bug you fixed
- **The notes say what is true now.** When a change makes one wrong, fix it in the same PR: correct or delete the fact, mark a replaced ADR `superseded by ADR-NNN` in its heading, and delete a design doc in `docs/plans/` whose design is gone. Past work is in `git log --first-parent main` and the issues, not in the notes

When debugging, instrument with logging before attempting a fix, and confirm the fix is actually running.

<!-- dev-workflow:end -->

## Workflow Specifics

- **Gate:** `make check`
- **Merge policy:** ADR-008 records why the repo merges with merge commits and protects `main`
- **Worktree setup:** the first `pnpm` command installs `node_modules` (#147). Cargo dependencies come prebuilt from the shared build dir (ADR-006), so the first build compiles only `skriv`
- **Shared Cargo build dir:** never run `make clean` or `cargo clean` (they wipe it for every checkout), and concurrent Cargo builds wait on its lock. Only one `make dev` can run at a time (Tauri pins port 1420); e2e runs pick a port per checkout and can run in parallel (#145)
- **Debugging:** `docs/project_notes/key_facts.md` covers the CodeMirror and ProseMark internals. Check that a fix is running in the webview's DevTools, not the terminal
- **Public repo:** never commit secrets or private notes

## Formatting & Linting

- **Rust:** `cargo fmt` + `clippy` (config in `src-tauri/rustfmt.toml`)
- **TypeScript:** ESLint (`eslint.config.js`) + Prettier (`.prettierrc`), managed by pnpm
- Run `make check` before committing

## License

MIT. All dependencies are permissive (MIT, Apache-2.0, CC0, or MPL-2.0/Apache-2.0 dual).
