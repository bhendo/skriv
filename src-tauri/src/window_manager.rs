use notify::{recommended_watcher, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const SELF_WRITE_SUPPRESSION_MS: u64 = 1000;
const DEBOUNCE_MS: u64 = 300;

#[derive(Default)]
pub struct WindowState {
    pub file_path: Option<PathBuf>,
    /// Dropping the watcher stops it and drops its sender, which ends the
    /// debounce thread.
    pub watcher: Option<RecommendedWatcher>,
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
                let _ = app_handle.emit_to(&label, "file-changed", ());
            }
        });
    });

    Ok(watcher)
}

/// Find the window that has `path` open and focus it. Returns its label.
/// Shared by every "is this file already open somewhere?" entry point so the
/// path-matching and focus semantics can never drift apart.
pub fn focus_window_for_path(app: &tauri::AppHandle, path: &Path) -> Option<String> {
    let manager = app.state::<WindowManager>();
    let label = manager.find_by_path(path)?;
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
    pub fn next_label(&self) -> String {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        format!("window-{}", id)
    }

    /// Register a new window with empty state.
    pub fn register(&self, label: &str) {
        let mut windows = self.windows.lock().unwrap();
        windows.insert(label.to_string(), WindowState::default());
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

    /// Set the file path for a window.
    pub fn set_file_path(&self, label: &str, path: Option<PathBuf>) {
        self.with_state_mut(label, |state| {
            state.file_path = path;
        });
    }

    /// Watch `path` for `label` and update the path→window mapping as one
    /// step: the mapping changes only after the watch is live, so a failed
    /// watch can never leave it claiming a file the window doesn't show.
    /// `path` must be canonical (callers hold a ValidatedPath), so it matches
    /// the form find_by_path compares against.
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
        const NOT_FOUND: &str = "Window not found";
        let last_self_write = self
            .get_state(label, |state| state.last_self_write.clone())
            .ok_or(NOT_FOUND)?;
        let watcher = start_watcher(path, label.to_string(), last_self_write, app_handle)?;
        let old = {
            let mut windows = self.windows.lock().unwrap();
            // If the window closed meanwhile, the guard drops before `watcher`.
            let state = windows.get_mut(label).ok_or(NOT_FOUND)?;
            state.file_path = Some(path.to_path_buf());
            state.watcher.replace(watcher)
        };
        drop(old); // after the lock: stopping a watcher joins its thread
        Ok(())
    }

    /// Drop a path→window mapping that a failed open left unfulfilled.
    /// A window whose open ever succeeded has a live watcher, so a missing
    /// watcher marks the claim as provisional (create_window and
    /// open_or_focus_paths pre-claim before the webview mounts); a window
    /// still showing a previously loaded copy of the file keeps its mapping.
    pub fn release_unfulfilled_claim(&self, label: &str, path: &Path) {
        self.with_state_mut(label, |state| {
            if state.watcher.is_none() && state.file_path.as_deref() == Some(path) {
                state.file_path = None;
            }
        });
    }

    /// Find a window with no file open (blank window).
    pub fn find_blank(&self) -> Option<String> {
        let windows = self.windows.lock().unwrap();
        for (label, state) in windows.iter() {
            if state.file_path.is_none() {
                return Some(label.clone());
            }
        }
        None
    }

    /// Find the window label that has a given file path open.
    pub fn find_by_path(&self, path: &Path) -> Option<String> {
        let windows = self.windows.lock().unwrap();
        for (label, state) in windows.iter() {
            if state.file_path.as_deref() == Some(path) {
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

    /// Build a new webview window with standard configuration and focus it.
    pub fn build_window(
        app: &tauri::AppHandle,
        label: &str,
    ) -> Result<tauri::WebviewWindow, String> {
        let url = tauri::WebviewUrl::App("index.html".into());
        let nav_app = app.clone();
        let window = tauri::webview::WebviewWindowBuilder::new(app, label, url)
            .title("Untitled")
            .inner_size(900.0, 700.0)
            // Windows stay on the app (#129, ADR-007); the page opens links.
            .on_navigation(move |url| crate::navigation::allow_navigation(&nav_app, url))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .build()
            .map_err(|e| format!("Failed to create window: {}", e))?;
        let _ = window.set_focus();
        Ok(window)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn register_and_remove_window() {
        let mgr = WindowManager::default();
        mgr.register("win-0");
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
    fn find_by_path_returns_matching_label() {
        let mgr = WindowManager::default();
        mgr.register("win-0");
        let target = PathBuf::from("/docs/test.md");
        mgr.set_file_path("win-0", Some(target.clone()));

        assert_eq!(mgr.find_by_path(&target), Some("win-0".to_string()));
        assert_eq!(mgr.find_by_path(&PathBuf::from("/other.md")), None);
    }

    #[test]
    fn failed_watch_keeps_previous_watch() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("watched.md");
        std::fs::write(&file, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0");
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &file, app.handle().clone())
            .unwrap();

        let missing = dir.path().join("missing.md");
        let result = mgr.watch_and_track("win-0", &missing, app.handle().clone());

        assert!(result.is_err());
        assert!(mgr.get_state("win-0", |s| s.watcher.is_some()).unwrap());
        assert_eq!(mgr.find_by_path(&file), Some("win-0".to_string()));
    }

    #[test]
    fn watching_a_new_file_replaces_the_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first.md");
        let second = dir.path().join("second.md");
        std::fs::write(&first, "").unwrap();
        std::fs::write(&second, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0");
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &first, app.handle().clone())
            .unwrap();
        mgr.watch_and_track("win-0", &second, app.handle().clone())
            .unwrap();

        assert_eq!(mgr.find_by_path(&first), None);
        assert_eq!(mgr.find_by_path(&second), Some("win-0".to_string()));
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
        assert_eq!(mgr.find_by_path(&file), None);
    }

    #[test]
    fn watch_and_track_failure_leaves_mapping_untouched() {
        let mgr = WindowManager::default();
        mgr.register("win-0");
        let app = tauri::test::mock_app();

        let missing = PathBuf::from("/nonexistent/missing.md");
        let result = mgr.watch_and_track("win-0", &missing, app.handle().clone());

        assert!(result.is_err());
        assert_eq!(mgr.find_by_path(&missing), None);
    }

    #[test]
    fn release_unfulfilled_claim_clears_unwatched_claim() {
        let mgr = WindowManager::default();
        mgr.register("win-0");
        let path = PathBuf::from("/docs/claimed.md");
        // Pre-claim with no live watcher, as create_window does.
        mgr.set_file_path("win-0", Some(path.clone()));

        mgr.release_unfulfilled_claim("win-0", &path);

        assert_eq!(mgr.find_by_path(&path), None);
    }

    #[test]
    fn release_unfulfilled_claim_keeps_watched_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("loaded.md");
        std::fs::write(&file, "").unwrap();

        let mgr = WindowManager::default();
        mgr.register("win-0");
        let app = tauri::test::mock_app();
        mgr.watch_and_track("win-0", &file, app.handle().clone())
            .unwrap();

        // A failed reload of an already-loaded file must not drop the mapping.
        mgr.release_unfulfilled_claim("win-0", &file);

        assert_eq!(mgr.find_by_path(&file), Some("win-0".to_string()));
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
        mgr.register("a");
        mgr.register("b");
        assert_eq!(mgr.window_count(), 2);
        mgr.remove("a");
        assert_eq!(mgr.window_count(), 1);
    }
}
