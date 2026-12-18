use crate::doc_id::{DocId, S3Folder, S3Uri};
use crate::s3::{FolderListing, S3Clients};
use crate::validated_path::ValidatedPath;
use crate::window_manager::{focus_window_for_doc, DocWatch, WindowManager};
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

/// The document a page string names: an S3 object, or a local markdown file
/// (validated, which touches the disk).
async fn resolve_doc(path: String) -> Result<DocId, String> {
    match S3Uri::from_doc(&path)? {
        Some(uri) => Ok(DocId::S3(uri)),
        None => {
            blocking_io(move || {
                Ok(DocId::Local(
                    ValidatedPath::new(&path)?.as_path().to_path_buf(),
                ))
            })
            .await
        }
    }
}

/// S3 documents can't be saved yet (#181); the page doesn't try, so this
/// only guards the command.
fn refuse_s3_write(path: &str) -> Result<(), String> {
    if crate::doc_id::is_s3(path) {
        return Err("S3 documents are read-only".into());
    }
    Ok(())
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
    if let Some(uri) = S3Uri::from_doc(&path)? {
        return open_s3_document(uri, record_recent, window).await;
    }
    blocking_io(move || {
        let validated = ValidatedPath::new(&path)?;
        let app_handle = window.app_handle();
        let manager = app_handle.state::<WindowManager>();
        let label = window.label();
        let doc = DocId::Local(validated.as_path().to_path_buf());

        let content = (|| -> Result<String, String> {
            crate::scope::expand_scope_for_file(app_handle, validated.as_path())?;
            let content = read_validated(&validated)?;
            manager.watch_and_track(label, validated.as_path(), app_handle.clone())?;
            Ok(content)
        })()
        .inspect_err(|_| manager.release_unfulfilled_claim(label, &doc))?;

        if record_recent {
            crate::recents::record_open(app_handle, &doc);
        }
        crate::platform::set_represented_filename(&window, Some(validated.as_path()));
        Ok(content)
    })
    .await
}

/// open_document for an S3 object: read it, start polling it, and update
/// the doc→window mapping, with the same all-or-nothing rule as a local
/// file. S3 objects add nothing to the asset scope.
async fn open_s3_document(
    uri: S3Uri,
    record_recent: bool,
    window: tauri::Window,
) -> Result<String, String> {
    let app_handle = window.app_handle();
    let manager = app_handle.state::<WindowManager>();
    let label = window.label();
    let doc = DocId::S3(uri.clone());

    let opened = async {
        let client = app_handle
            .state::<S3Clients>()
            .for_bucket(&uri.bucket)
            .await?;
        let (content, etag) = crate::s3::get_markdown(&client, &uri).await?;
        let poll = crate::s3::start_poll(client, uri, etag, label.to_owned(), app_handle.clone());
        manager.track(label, doc.clone(), DocWatch::S3(poll))?;
        Ok::<_, String>(content)
    }
    .await;
    let content = opened.inspect_err(|_| manager.release_unfulfilled_claim(label, &doc))?;

    if record_recent {
        crate::recents::record_open(app_handle, &doc);
    }
    // A window that showed a local file drops its proxy icon.
    crate::platform::set_represented_filename(&window, None);
    Ok(content)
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
    refuse_s3_write(&path)?;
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
    refuse_s3_write(&path)?;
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
        let doc = DocId::Local(validated.as_path().to_path_buf());
        crate::recents::record_open(app_handle, &doc);
        crate::platform::set_represented_filename(&window, Some(validated.as_path()));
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
            state.doc.as_ref().map(DocId::to_string)
        })
        .flatten()
}

/// Focus the window that already has `path` open, if it is a different window.
/// Returns true when focus was transferred (the caller should not re-open the file).
#[tauri::command]
pub async fn focus_existing_window(path: String, window: tauri::Window) -> Result<bool, String> {
    let doc = resolve_doc(path).await?;
    Ok(
        focus_window_for_doc(window.app_handle(), &doc)
            .is_some_and(|label| label != window.label()),
    )
}

#[derive(Debug, serde::Serialize)]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
}

/// List the markdown files in the directory containing `path` (the currently
/// open file), or for an S3 object the files under its key's prefix.
/// Non-recursive; sorted case-insensitively by name.
#[tauri::command]
pub async fn list_markdown_files(
    path: String,
    app_handle: tauri::AppHandle,
) -> Result<Vec<DirEntryInfo>, String> {
    if let Some(uri) = S3Uri::from_doc(&path)? {
        let listing = list_folder(&app_handle, uri.folder()).await?;
        return Ok(listing.files);
    }
    blocking_io(move || markdown_files_beside(&path)).await
}

async fn list_folder(
    app_handle: &tauri::AppHandle,
    folder: S3Folder,
) -> Result<FolderListing, String> {
    let client = app_handle
        .state::<S3Clients>()
        .for_bucket(&folder.bucket)
        .await?;
    crate::s3::list_folder(&client, &folder).await
}

/// The sub-folders and markdown files at an `s3://bucket/prefix/` location,
/// for the Open from S3 browser.
#[tauri::command]
pub async fn list_s3_folder(
    location: String,
    app_handle: tauri::AppHandle,
) -> Result<FolderListing, String> {
    list_folder(&app_handle, S3Folder::parse(&location)?).await
}

/// The buckets the current profile may list; None when it may not.
#[tauri::command]
pub async fn list_s3_buckets(app_handle: tauri::AppHandle) -> Result<Option<Vec<String>>, String> {
    let client = app_handle.state::<S3Clients>().any_region().await;
    crate::s3::list_buckets(&client).await
}

#[derive(Debug, serde::Serialize)]
pub struct AwsProfiles {
    profiles: Vec<String>,
    /// None: the default chain picks (`AWS_PROFILE`, else `default`).
    selected: Option<String>,
}

/// The AWS profiles configured on this machine, and the one S3 uses.
#[tauri::command]
pub async fn list_aws_profiles(app_handle: tauri::AppHandle) -> Result<AwsProfiles, String> {
    let home = app_handle.path().home_dir().map_err(|e| e.to_string())?;
    let profiles = blocking_io(move || Ok(crate::s3::list_profiles(&home))).await?;
    let selected = app_handle.state::<S3Clients>().profile();
    Ok(AwsProfiles { profiles, selected })
}

#[tauri::command]
pub async fn set_aws_profile(
    profile: Option<String>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    blocking_io(move || app_handle.state::<S3Clients>().set_profile(profile)).await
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
    let doc = match path {
        Some(p) => {
            let doc = resolve_doc(p).await?;
            // Already open in a window: bring that one forward instead.
            if let Some(label) = focus_window_for_doc(&app_handle, &doc) {
                return Ok(label);
            }
            Some(doc)
        }
        None => None,
    };
    manager.open_window(&app_handle, doc)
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
