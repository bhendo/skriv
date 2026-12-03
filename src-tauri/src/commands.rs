use crate::validated_path::ValidatedPath;
use crate::window_manager::WindowManager;
use tauri::Manager;

/// Run a command's file-system work on the blocking thread pool (#119). A
/// plain command runs on the main thread, which also drives the webview, so
/// a slow volume (iCloud Drive, a network mount) froze the UI; an async
/// command without this would stall one of the runtime's few workers instead.
/// Every command that touches the disk goes through here.
async fn blocking_io<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("File operation failed: {}", e))?
}

/// Format a file operation error with the validated path context.
fn file_error(op: &str, path: &ValidatedPath, err: impl std::fmt::Display) -> String {
    format!("Failed to {} '{}': {}", op, path.to_string_lossy(), err)
}

fn read_validated(validated: &ValidatedPath) -> Result<String, String> {
    std::fs::read_to_string(validated.as_path()).map_err(|e| file_error("read", validated, e))
}

/// Open a document in this window: read it, watch it, and update the
/// path→window mapping as one operation. The mapping changes only after
/// both the read and the watch have succeeded (watch_and_track), and a
/// failed open drops a pre-claimed mapping that was never fulfilled
/// (release_unfulfilled_claim), so a partial failure can never leave the
/// mapping claiming a file the window doesn't show.
///
/// `record_recent` is false for reload-after-external-change, which re-opens
/// the same path and would otherwise pollute the recents list.
#[tauri::command]
pub async fn open_document(
    path: String,
    record_recent: bool,
    window: tauri::Window,
) -> Result<String, String> {
    blocking_io(move || {
        let validated = ValidatedPath::new(&path)?;
        let app_handle = window.app_handle();
        let manager = app_handle.state::<WindowManager>();
        let label = window.label();

        let content = (|| -> Result<String, String> {
            crate::scope::expand_scope_for_file(app_handle, validated.as_path())?;
            let content = read_validated(&validated)?;
            manager.watch_and_track(label, validated.as_path(), app_handle.clone())?;
            Ok(content)
        })()
        .inspect_err(|_| manager.release_unfulfilled_claim(label, validated.as_path()))?;

        if record_recent {
            crate::recents::record_open(app_handle, validated.as_path());
        }
        crate::platform::set_represented_filename(&window, validated.as_path());
        Ok(content)
    })
    .await
}

fn write_validated(validated: &ValidatedPath, content: &str) -> Result<(), String> {
    std::fs::write(validated.as_path(), content).map_err(|e| file_error("write", validated, e))
}

#[tauri::command]
pub async fn write_file(
    path: String,
    content: String,
    window: tauri::Window,
) -> Result<(), String> {
    blocking_io(move || {
        let validated = ValidatedPath::new(&path)?;
        window
            .state::<WindowManager>()
            .get_state(window.label(), |state| state.record_self_write());
        write_validated(&validated, &content)
    })
    .await
}

#[tauri::command]
pub async fn write_new_file(
    path: String,
    content: String,
    window: tauri::Window,
) -> Result<(), String> {
    blocking_io(move || {
        let validated = ValidatedPath::new_for_write(&path)?;
        write_validated(&validated, &content)?;

        // After successful write, update backend state
        let app_handle = window.app_handle();
        crate::scope::expand_scope_for_file(app_handle, validated.as_path())?;
        app_handle.state::<WindowManager>().watch_and_track(
            window.label(),
            validated.as_path(),
            app_handle.clone(),
        )?;
        // Save As creates a file that was never read — record it as recent here.
        crate::recents::record_open(app_handle, validated.as_path());
        crate::platform::set_represented_filename(&window, validated.as_path());
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn get_opened_file(
    window: tauri::Window,
    manager: tauri::State<'_, WindowManager>,
) -> Option<String> {
    manager
        .get_state(window.label(), |state| {
            state
                .file_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
        })
        .flatten()
}

/// Focus the window that already has `path` open, if it is a different window.
/// Returns true when focus was transferred (the caller should not re-open the file).
#[tauri::command]
pub async fn focus_existing_window(path: String, window: tauri::Window) -> Result<bool, String> {
    let validated = blocking_io(move || ValidatedPath::new(&path)).await?;
    Ok(
        crate::window_manager::focus_window_for_path(window.app_handle(), validated.as_path())
            .is_some_and(|label| label != window.label()),
    )
}

#[derive(Debug, serde::Serialize)]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
}

/// List the markdown files in the directory containing `path` (the currently
/// open file). Non-recursive; sorted case-insensitively by name.
#[tauri::command]
pub async fn list_markdown_files(path: String) -> Result<Vec<DirEntryInfo>, String> {
    blocking_io(move || markdown_files_beside(&path)).await
}

fn markdown_files_beside(path: &str) -> Result<Vec<DirEntryInfo>, String> {
    let validated = ValidatedPath::new(path)?;
    let dir = validated
        .as_path()
        .parent()
        .ok_or("File has no parent directory")?;

    let entries = std::fs::read_dir(dir)
        .map_err(|e| format!("Failed to read directory '{}': {}", dir.display(), e))?;

    let mut files: Vec<DirEntryInfo> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let entry_path = entry.path();
            if !crate::validated_path::has_markdown_extension(&entry_path) {
                return None;
            }
            // The listing already holds the type; metadata() would stat each file.
            if !entry.file_type().ok()?.is_file() {
                return None;
            }
            Some(DirEntryInfo {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry_path.to_string_lossy().to_string(),
            })
        })
        .collect();

    files.sort_by_cached_key(|f| f.name.to_lowercase());
    Ok(files)
}

/// The list's exists() prune sweep can block for seconds on a stale entry
/// from an unreachable network mount.
#[tauri::command]
pub async fn get_recent_files(app_handle: tauri::AppHandle) -> Result<Vec<String>, String> {
    blocking_io(move || Ok(app_handle.state::<crate::recents::RecentsStore>().list())).await
}

/// Cmd+Q from the webview, which claims the chord before the menu does.
#[tauri::command]
pub fn quit_app(app_handle: tauri::AppHandle) {
    crate::request_quit(&app_handle);
}

#[tauri::command]
pub async fn create_window(
    path: Option<String>,
    app_handle: tauri::AppHandle,
    manager: tauri::State<'_, WindowManager>,
) -> Result<String, String> {
    // Check if the file is already open in another window
    let canonical = if let Some(p) = path {
        let validated = blocking_io(move || ValidatedPath::new(&p)).await?;
        let c = validated.as_path().to_path_buf();
        if let Some(existing_label) = manager.find_by_path(&c) {
            if let Some(win) = app_handle.get_webview_window(&existing_label) {
                let _ = win.set_focus();
            }
            return Ok(existing_label);
        }
        Some(c)
    } else {
        None
    };

    let label = manager.next_label();
    crate::window_manager::WindowManager::build_window(&app_handle, &label)?;
    manager.register(&label);

    if let Some(c) = canonical {
        manager.set_file_path(&label, Some(c));
    }

    Ok(label)
}

#[tauri::command]
pub async fn close_window(
    window: tauri::Window,
    manager: tauri::State<'_, WindowManager>,
) -> Result<(), String> {
    // Dropping the window's state stops its file watcher.
    manager.remove(window.label());

    window
        .destroy()
        .map_err(|e| format!("Failed to close window: {}", e))?;

    if manager.window_count() == 0 {
        window.app_handle().exit(0);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn read_test_file(path: &str) -> Result<String, String> {
        let validated = ValidatedPath::new(path)?;
        read_validated(&validated)
    }

    fn write_test_file(path: &str, content: &str) -> Result<(), String> {
        let validated = ValidatedPath::new(path)?;
        write_validated(&validated, content)
    }

    #[test]
    fn test_read_validated_success() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.md");
        fs::write(&file_path, "# Hello").unwrap();
        let result = read_test_file(&file_path.to_string_lossy());
        assert_eq!(result.unwrap(), "# Hello");
    }

    #[test]
    fn test_read_validated_rejects_non_markdown() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        fs::write(&file_path, "hello").unwrap();
        let result = read_test_file(&file_path.to_string_lossy());
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("not a markdown file"));
    }

    #[test]
    fn test_read_validated_not_found() {
        let result = read_test_file("/nonexistent/file.md");
        assert!(result.is_err());
    }

    #[test]
    fn test_write_file_success() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("output.md");
        fs::write(&file_path, "").unwrap(); // create first so ValidatedPath::new works
        let result = write_test_file(&file_path.to_string_lossy(), "# Written");
        assert!(result.is_ok());
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "# Written");
    }

    #[test]
    fn test_write_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("new.md");
        let validated = ValidatedPath::new_for_write(&file_path.to_string_lossy()).unwrap();
        let result = write_validated(&validated, "# New file");
        assert!(result.is_ok());
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "# New file");
    }

    #[test]
    fn test_list_markdown_files_filters_and_sorts() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("Beta.md"), "").unwrap();
        fs::write(dir.path().join("alpha.markdown"), "").unwrap();
        fs::write(dir.path().join("notes.txt"), "").unwrap();
        fs::create_dir(dir.path().join("subdir.md")).unwrap();
        let open_file = dir.path().join("current.md");
        fs::write(&open_file, "# open").unwrap();

        let result = markdown_files_beside(&open_file.to_string_lossy()).unwrap();
        let names: Vec<&str> = result.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["alpha.markdown", "Beta.md", "current.md"]);
        assert!(result.iter().all(|e| e.path.ends_with(&e.name)));
    }

    // Regression for #96: dot-directories are ordinary directories — the
    // sensitive-dir blocklist that rejected them was removed.
    #[test]
    fn test_list_markdown_files_allows_dot_dir() {
        let dir = tempfile::tempdir().unwrap();
        let dot_dir = dir.path().join(".config");
        fs::create_dir(&dot_dir).unwrap();
        let file_path = dot_dir.join("notes.md");
        fs::write(&file_path, "").unwrap();

        let result = markdown_files_beside(&file_path.to_string_lossy()).unwrap();
        let names: Vec<&str> = result.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["notes.md"]);
    }

    #[test]
    fn test_list_markdown_files_nonexistent_input() {
        let result = markdown_files_beside("/nonexistent/file.md");
        assert!(result.is_err());
    }
}
