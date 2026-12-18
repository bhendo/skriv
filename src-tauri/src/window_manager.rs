use crate::doc_id::DocId;
use crate::s3::S3Poll;
use notify::{recommended_watcher, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const SELF_WRITE_SUPPRESSION_MS: u64 = 1000;
const WINDOW_NOT_FOUND: &str = "Window not found";
/// Tells a window its document changed outside it (useDocumentLifecycle).
pub const FILE_CHANGED_EVENT: &str = "file-changed";
const DEBOUNCE_MS: u64 = 300;

/// What tells a window that its document changed elsewhere. Held only to be
/// dropped: dropping a file watcher stops it and drops its sender, which ends
/// the debounce thread; dropping a poll aborts it.
pub enum DocWatch {
    File(RecommendedWatcher),
    S3(S3Poll),
}

#[derive(Default)]
pub struct WindowState {
    pub doc: Option<DocId>,
    pub watch: Option<DocWatch>,
    pub last_self_write: Arc<Mutex<Option<Instant>>>,
}

impl WindowState {
    pub fn record_self_write(&self) {
        *self.last_self_write.lock().unwrap() = Some(Instant::now());
    }
}

/// Start watching `path` for changes made outside this window, emitting
/// `file-changed` to `label` after a quiet period. Writes recorded in
/// `last_self_write` are the window's own saves and stay silent.
fn start_watcher<R: tauri::Runtime>(
    path: &Path,
    label: String,
    last_self_write: Arc<Mutex<Option<Instant>>>,
    app_handle: AppHandle<R>,
) -> Result<RecommendedWatcher, String> {
    let (tx, rx) = std::sync::mpsc::channel();

    let mut watcher = recommended_watcher(move |res: Result<notify::Event, _>| {
        if let Ok(event) = res {
            if matches!(event.kind, EventKind::Modify(_)) {
                let _ = tx.send(());
            }
        }
    })
    .map_err(|e| format!("Failed to create watcher: {}", e))?;

    watcher
        .watch(path, RecursiveMode::NonRecursive)
        .map_err(|e| format!("Failed to watch '{}': {}", path.display(), e))?;

    std::thread::spawn(move || {
        crate::watcher::run_debounce_loop(rx, Duration::from_millis(DEBOUNCE_MS), move || {
            let suppress = last_self_write
                .lock()
                .unwrap()
                .is_some_and(|t| t.elapsed() < Duration::from_millis(SELF_WRITE_SUPPRESSION_MS));
            if !suppress {
                let _ = app_handle.emit_to(&label, FILE_CHANGED_EVENT, ());
            }
        });
    });

    Ok(watcher)
}

/// Find the window that has `doc` open and focus it. Returns its label.
/// Shared by every "is this file already open somewhere?" entry point so the
/// matching and focus semantics can never drift apart.
pub fn focus_window_for_doc<R: tauri::Runtime>(app: &AppHandle<R>, doc: &DocId) -> Option<String> {
    let manager = app.state::<WindowManager>();
    let label = manager.find_by_doc(doc)?;
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_focus();
    }
    Some(label)
}

#[derive(Default)]
pub struct WindowManager {
    windows: Mutex<HashMap<String, WindowState>>,
    next_id: AtomicU64,
}

impl WindowManager {
    /// Generate the next unique window label.
    fn next_label(&self) -> String {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        format!("window-{}", id)
    }

    /// Register a window, with the document it is about to open if there is one.
    pub fn register(&self, label: &str, doc: Option<DocId>) {
        let state = WindowState {
            doc,
            ..WindowState::default()
        };
        self.windows
            .lock()
            .unwrap()
            .insert(label.to_string(), state);
    }

    /// Open a new window, claiming `doc` for it when given. The window
    /// is registered before its webview exists, so the page's first
    /// `get_opened_file` sees the claim and a second open of the same file
    /// finds this window instead of opening another; a failed build
    /// unregisters it.
    pub fn open_window<R: tauri::Runtime>(
        &self,
        app: &AppHandle<R>,
        doc: Option<DocId>,
    ) -> Result<String, String> {
        let label = self.next_label();
        self.register(&label, doc);
        build_window(app, &label).inspect_err(|_| self.remove(&label))?;
        Ok(label)
    }

    /// Remove a window's state. The state drops after the lock is released:
    /// dropping its watcher joins the watcher's run-loop thread.
    pub fn remove(&self, label: &str) {
        let removed = self.windows.lock().unwrap().remove(label);
        drop(removed);
    }

    /// Access a window's state within a closure. Returns None if not found.
    pub fn get_state<R>(&self, label: &str, f: impl FnOnce(&WindowState) -> R) -> Option<R> {
        let windows = self.windows.lock().unwrap();
        windows.get(label).map(f)
    }

    /// Mutably access a window's state within a closure. Returns None if not found.
    pub fn with_state_mut<R>(
        &self,
        label: &str,
        f: impl FnOnce(&mut WindowState) -> R,
    ) -> Option<R> {
        let mut windows = self.windows.lock().unwrap();
        windows.get_mut(label).map(f)
    }

    /// Claim `doc` for a window that is about to open it.
    pub fn set_doc(&self, label: &str, doc: DocId) {
        self.with_state_mut(label, |state| {
            state.doc = Some(doc);
        });
    }

    /// Watch the local file `path` for `label` and update the doc→window
    /// mapping as one step: the mapping changes only after the watch is
    /// live, so a failed watch can never leave it claiming a file the window
    /// doesn't show. `path` must be canonical (callers hold a ValidatedPath),
    /// so it matches the form find_by_doc compares against.
    ///
    /// Starting a watcher spawns threads and waits on FSEvents, and stopping
    /// the old one joins its thread, so both happen outside the windows lock
    /// (#119); only the swap holds it.
    pub fn watch_and_track<R: tauri::Runtime>(
        &self,
        label: &str,
        path: &Path,
        app_handle: AppHandle<R>,
    ) -> Result<(), String> {
        let last_self_write = self
            .get_state(label, |state| state.last_self_write.clone())
            .ok_or(WINDOW_NOT_FOUND)?;
        let watcher = start_watcher(path, label.to_string(), last_self_write, app_handle)?;
        self.track(
            label,
            DocId::Local(path.to_path_buf()),
            DocWatch::File(watcher),
        )
    }

    /// Make `doc`, watched by `watch`, the window's document. If the window
    /// closed meanwhile, `watch` drops (stops) after the lock is released.
    pub fn track(&self, label: &str, doc: DocId, watch: DocWatch) -> Result<(), String> {
        let old = {
            let mut windows = self.windows.lock().unwrap();
            let state = windows.get_mut(label).ok_or(WINDOW_NOT_FOUND)?;
            state.doc = Some(doc);
            state.watch.replace(watch)
        };
        drop(old); // after the lock: stopping a watcher joins its thread
        Ok(())
    }

    /// Drop a doc→window mapping that a failed open left unfulfilled.
    /// A window whose open ever succeeded has a live watch, so a missing
    /// watch marks the claim as provisional (open_window, and
    /// open_or_focus_paths handing a file to a blank window, claim it before
    /// the page opens it); a window still showing a previously loaded copy
    /// of the document keeps its mapping.
    pub fn release_unfulfilled_claim(&self, label: &str, doc: &DocId) {
        self.with_state_mut(label, |state| {
            if state.watch.is_none() && state.doc.as_ref() == Some(doc) {
                state.doc = None;
            }
        });
    }

    /// Find a window with no file open (blank window).
    pub fn find_blank(&self) -> Option<String> {
        let windows = self.windows.lock().unwrap();
        for (label, state) in windows.iter() {
            if state.doc.is_none() {
                return Some(label.clone());
            }
        }
        None
    }

    /// Find the window label that has a given document open.
    pub fn find_by_doc(&self, doc: &DocId) -> Option<String> {
        let windows = self.windows.lock().unwrap();
        for (label, state) in windows.iter() {
            if state.doc.as_ref() == Some(doc) {
                return Some(label.clone());
            }
        }
        None
    }

    /// Return the number of registered windows.
    pub fn window_count(&self) -> usize {
        self.windows.lock().unwrap().len()
    }

    /// Get all window labels.
    pub fn labels(&self) -> Vec<String> {
        self.windows.lock().unwrap().keys().cloned().collect()
    }
}

/// A new window's inner size. 1280 wide leaves the outline's list room right
/// of the 860 px text column (#164), so a first window, which opens with the
/// outline and without Files (#162), shows the list instead of the ticks
/// (#166). layout.spec.ts reads the width.
const NEW_WINDOW_WIDTH: f64 = 1280.0;
const NEW_WINDOW_HEIGHT: f64 = 700.0;

/// Build a new webview window with standard configuration and focus it.
fn build_window<R: tauri::Runtime>(app: &AppHandle<R>, label: &str) -> Result<(), String> {
    let url = tauri::WebviewUrl::App("index.html".into());
    let nav_app = app.clone();
    let window = tauri::webview::WebviewWindowBuilder::new(app, label, url)
        .title("Untitled")
        .inner_size(NEW_WINDOW_WIDTH, NEW_WINDOW_HEIGHT)
        // Windows stay on the app (#129, ADR-007); the page opens links.
        .on_navigation(move |url| crate::navigation::allow_navigation(&nav_app, url))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()
        .map_err(|e| format!("Failed to create window: {}", e))?;
    let _ = window.set_focus();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn local(path: &Path) -> DocId {
        DocId::Local(path.to_path_buf())
    }

    #[test]
    fn register_and_remove_window() {
        let mgr = WindowManager::default();
        mgr.register("win-0", None);
        assert!(mgr.get_state("win-0", |_| ()).is_some());

        mgr.remove("win-0");
        assert!(mgr.get_state("win-0", |_| ()).is_none());
    }

    #[test]
    fn next_label_increments() {
        let mgr = WindowManager::default();
        assert_eq!(mgr.next_label(), "window-0");
        assert_eq!(mgr.next_label(), "window-1");
    }

    #[test]
    fn find_by_doc_returns_matching_label() {
        let mgr = WindowManager::default();
        let target = PathBuf::from("/docs/test.md");
        mgr.register("win-0", Some(local(&target)));

        assert_eq!(mgr.find_by_doc(&local(&target)), Some("win-0".to_string()));
        assert_eq!(mgr.find_by_doc(&local(&PathBuf::from("/other.md"))), None);
    }

    #[test]
    fn s3_documents_match_by_bucket_and_key() {
        let s3 = |doc: &str| DocId::S3(crate::doc_id::S3Uri::from_doc(doc).unwrap().unwrap());
        let mgr = WindowManager::default();
        mgr.register("win-0", Some(s3("s3://bucket/notes/a.md")));

        assert_eq!(
            mgr.find_by_doc(&s3("s3://bucket/notes/a.md")),
            Some("win-0".to_string())
        );
        assert_eq!(mgr.find_by_doc(&s3("s3://other/notes/a.md")), None);
        assert_eq!(mgr.find_by_doc(&s3("s3://bucket/a.md")), None);
        // A local path spelled like the URI is a different document.
        assert_eq!(
            mgr.find_by_doc(&local(Path::new("s3://bucket/notes/a.md"))),
            None
        );
    }

    #[test]
    fn failed_watch_keeps_previous_watch() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("watched.md");
        std::fs::write(&file, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0", None);
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &file, app.handle().clone())
            .unwrap();

        let missing = dir.path().join("missing.md");
        let result = mgr.watch_and_track("win-0", &missing, app.handle().clone());

        assert!(result.is_err());
        assert!(mgr.get_state("win-0", |s| s.watch.is_some()).unwrap());
        assert_eq!(mgr.find_by_doc(&local(&file)), Some("win-0".to_string()));
    }

    #[test]
    fn watching_a_new_file_replaces_the_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first.md");
        let second = dir.path().join("second.md");
        std::fs::write(&first, "").unwrap();
        std::fs::write(&second, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0", None);
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &first, app.handle().clone())
            .unwrap();
        mgr.watch_and_track("win-0", &second, app.handle().clone())
            .unwrap();

        assert_eq!(mgr.find_by_doc(&local(&first)), None);
        assert_eq!(mgr.find_by_doc(&local(&second)), Some("win-0".to_string()));
    }

    #[test]
    fn watch_and_track_for_unknown_window_fails() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("orphan.md");
        std::fs::write(&file, "").unwrap();

        let mgr = WindowManager::default();
        let app = tauri::test::mock_app();
        let result = mgr.watch_and_track("gone", &file, app.handle().clone());

        assert!(result.is_err());
        assert_eq!(mgr.find_by_doc(&local(&file)), None);
    }

    #[test]
    fn watch_and_track_failure_leaves_mapping_untouched() {
        let mgr = WindowManager::default();
        mgr.register("win-0", None);
        let app = tauri::test::mock_app();

        let missing = PathBuf::from("/nonexistent/missing.md");
        let result = mgr.watch_and_track("win-0", &missing, app.handle().clone());

        assert!(result.is_err());
        assert_eq!(mgr.find_by_doc(&local(&missing)), None);
    }

    #[test]
    fn release_unfulfilled_claim_clears_unwatched_claim() {
        let mgr = WindowManager::default();
        let path = PathBuf::from("/docs/claimed.md");
        // Pre-claim with no live watcher, as open_window does.
        mgr.register("win-0", Some(local(&path)));

        mgr.release_unfulfilled_claim("win-0", &local(&path));

        assert_eq!(mgr.find_by_doc(&local(&path)), None);
    }

    #[test]
    fn release_unfulfilled_claim_keeps_watched_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("loaded.md");
        std::fs::write(&file, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0", None);
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &file, app.handle().clone())
            .unwrap();

        // A failed reload of an already-loaded file must not drop the mapping.
        mgr.release_unfulfilled_claim("win-0", &local(&file));

        assert_eq!(mgr.find_by_doc(&local(&file)), Some("win-0".to_string()));
    }

    #[test]
    fn open_window_claims_its_file_before_the_page_loads() {
        let app = tauri::test::mock_app();
        let mgr = WindowManager::default();
        let path = PathBuf::from("/docs/new.md");

        let label = mgr.open_window(app.handle(), Some(local(&path))).unwrap();

        assert!(app.get_webview_window(&label).is_some());
        assert_eq!(mgr.find_by_doc(&local(&path)), Some(label));
    }

    #[test]
    fn failed_open_window_unregisters() {
        let app = tauri::test::mock_app();
        let mgr = WindowManager::default();
        // Take the label open_window will pick, so its build fails.
        build_window(app.handle(), "window-0").unwrap();
        let path = PathBuf::from("/docs/new.md");

        assert!(mgr.open_window(app.handle(), Some(local(&path))).is_err());

        assert_eq!(mgr.window_count(), 0);
        assert_eq!(mgr.find_by_doc(&local(&path)), None);
    }

    #[test]
    fn remove_nonexistent_is_noop() {
        let mgr = WindowManager::default();
        mgr.remove("no-such-window"); // should not panic
    }

    #[test]
    fn window_count() {
        let mgr = WindowManager::default();
        assert_eq!(mgr.window_count(), 0);
        mgr.register("a", None);
        mgr.register("b", None);
        assert_eq!(mgr.window_count(), 2);
        mgr.remove("a");
        assert_eq!(mgr.window_count(), 1);
    }
}
