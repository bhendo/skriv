mod commands;
mod doc_id;
mod folder;
mod menu;
mod navigation;
mod platform;
mod recents;
mod s3;
mod scope;
mod validated_path;
pub(crate) mod watcher;
pub mod window_manager;

#[cfg(test)]
mod e2e_permissions;

use doc_id::DocId;
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};

/// Files named on a command line (`argv[0]` is the binary). Relative paths
/// resolve against `cwd`: the directory of the process that was launched,
/// which for a second launch is the forwarded one, not this process's.
fn cli_paths(argv: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    argv.into_iter()
        .skip(1)
        .filter_map(|arg| resolve_file_path(&arg, cwd))
        .collect()
}

fn resolve_file_path(arg: &str, cwd: &Path) -> Option<PathBuf> {
    if arg.starts_with('-') {
        return None;
    }
    let path = match tauri::Url::parse(arg) {
        Ok(url) if url.scheme() == "file" => url.to_file_path().ok()?,
        _ => PathBuf::from(arg),
    };
    cwd.join(path).canonicalize().ok()
}

/// The directory this process was launched from.
fn launch_dir() -> PathBuf {
    // `tauri dev` runs the binary from src-tauri/; pnpm's INIT_CWD is where
    // the command was typed, so dev-time arguments resolve from there.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("INIT_CWD") {
        return PathBuf::from(dir);
    }
    std::env::current_dir().unwrap_or_default()
}

/// Quit the way closing works: ask every window to close, and each one saves
/// or prompts about unsaved changes through the same path as Cmd+W. The last
/// `close_window` exits the app; with no windows left, exit now.
pub(crate) fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let labels = app.state::<window_manager::WindowManager>().labels();
    if labels.is_empty() {
        app.exit(0);
        return;
    }
    for label in labels {
        // Per-window emit: a broadcast would deliver N copies to every
        // window and trigger duplicate prompts.
        let _ = app.emit_to(&label, "quit-requested", ());
    }
}

/// Show each file: focus the window that has it open, fill a blank window,
/// or open a new one; with no files, open a blank window. Paths must be
/// canonical, the form windows record theirs in.
pub(crate) fn open_or_focus_paths<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    paths: Vec<PathBuf>,
) {
    let manager = app.state::<window_manager::WindowManager>();

    if paths.is_empty() {
        let _ = manager.open_window(app, None);
        return;
    }

    for doc in paths.into_iter().map(DocId::Local) {
        if window_manager::focus_window_for_doc(app, &doc).is_some() {
            continue;
        }

        // Reuse a blank window if one exists (e.g., setup created one before
        // macOS Opened event arrived with the file path)
        if let Some(blank_label) = manager.find_blank() {
            let path_str = doc.to_string();
            manager.set_doc(&blank_label, doc);
            if let Some(win) = app.get_webview_window(&blank_label) {
                let _ = win.set_focus();
                // Tell the already-loaded frontend to open the file.
                // emit() would broadcast to every window; target this one only.
                let _ = app.emit_to(&blank_label, "file-opened", path_str);
            }
            continue;
        }

        let _ = manager.open_window(app, Some(doc));
    }
}

/// Open files that arrive from outside the app: Finder, or a second launch.
/// `resolve` finds them on disk, which can stall on a slow or network
/// volume, so it runs off the event loop (#119); the windows then open on
/// the main thread with the rest of the window bookkeeping.
fn open_external_paths(
    app: &tauri::AppHandle,
    resolve: impl FnOnce() -> Vec<PathBuf> + Send + 'static,
) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let paths = resolve();
        let main = app.clone();
        let _ = app.run_on_main_thread(move || open_or_focus_paths(&main, paths));
    });
}

pub fn run() {
    tauri::Builder::default()
        .manage(window_manager::WindowManager::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            open_external_paths(app, move || cli_paths(argv, Path::new(&cwd)));
        }))
        .invoke_handler(tauri::generate_handler![
            commands::open_document,
            commands::write_file,
            commands::write_new_file,
            commands::get_opened_file,
            commands::create_window,
            commands::close_window,
            commands::focus_existing_window,
            commands::list_document_folder,
            commands::get_recent_files,
            commands::list_folder,
            commands::list_s3_buckets,
            commands::list_aws_profiles,
            commands::set_aws_profile,
            commands::quit_app,
            menu::sync_auto_save_menu,
        ])
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let _ = std::fs::create_dir_all(&config_dir);
            app.manage(recents::RecentsStore::load(config_dir.join("recents.json")));
            app.manage(s3::S3Clients::load(config_dir.join("s3.json")));

            menu::init(app)?;

            let paths = cli_paths(std::env::args(), &launch_dir());

            if !paths.is_empty() {
                // CLI args have file paths — open them now
                open_or_focus_paths(app.handle(), paths);
            } else {
                // No CLI args. On macOS, file associations deliver paths via
                // RunEvent::Opened (not CLI args), so defer blank window creation
                // to MainEventsCleared to give Opened a chance to fire first.
                // On other platforms, create the blank window immediately.
                #[cfg(not(target_os = "macos"))]
                let _ = app
                    .state::<window_manager::WindowManager>()
                    .open_window(app.handle(), None);
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run({
            let mut needs_initial_window = true;
            move |app, event| {
                match event {
                    #[cfg(target_os = "macos")]
                    tauri::RunEvent::Opened { urls } => {
                        needs_initial_window = false;
                        open_external_paths(app, move || {
                            urls.iter()
                                .filter_map(|url| url.to_file_path().ok()?.canonicalize().ok())
                                .collect()
                        });
                    }
                    tauri::RunEvent::MainEventsCleared if needs_initial_window => {
                        // After the first batch of events, if no window was created
                        // (no CLI args, no macOS Opened event), create a blank one.
                        needs_initial_window = false;
                        let manager = app.state::<window_manager::WindowManager>();
                        if manager.window_count() == 0 {
                            let _ = manager.open_window(app, None);
                        }
                    }
                    tauri::RunEvent::ExitRequested { api, code, .. } => {
                        if code.is_some() {
                            return;
                        }
                        api.prevent_exit();
                        request_quit(app);
                    }
                    _ => {}
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app_with_manager() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_app();
        app.manage(window_manager::WindowManager::default());
        app
    }

    // #138: the menu's Quit and the webview's Cmd+Q both come here; every
    // window must get exactly one chance to save or prompt.
    #[test]
    fn request_quit_asks_each_window_once() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use tauri::Listener;

        let app = app_with_manager();
        let manager = app.state::<window_manager::WindowManager>();
        manager.register("window-0", None);
        manager.register("window-1", None);

        let asked = Arc::new(AtomicUsize::new(0));
        let counter = asked.clone();
        app.listen_any("quit-requested", move |_| {
            counter.fetch_add(1, Ordering::SeqCst);
        });

        request_quit(app.handle());
        assert_eq!(asked.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn opening_an_open_file_focuses_its_window() {
        let app = app_with_manager();
        let path = PathBuf::from("/docs/a.md");

        open_or_focus_paths(app.handle(), vec![path.clone()]);
        open_or_focus_paths(app.handle(), vec![path.clone()]);

        let manager = app.state::<window_manager::WindowManager>();
        assert_eq!(manager.window_count(), 1);
        assert!(manager.find_by_doc(&DocId::Local(path.clone())).is_some());
    }

    #[test]
    fn a_blank_window_takes_the_next_file() {
        let app = app_with_manager();
        let manager = app.state::<window_manager::WindowManager>();
        open_or_focus_paths(app.handle(), vec![]);
        let blank = manager.find_blank().unwrap();

        let path = PathBuf::from("/docs/a.md");
        open_or_focus_paths(app.handle(), vec![path.clone()]);

        assert_eq!(manager.window_count(), 1);
        assert_eq!(
            manager.find_by_doc(&DocId::Local(path.clone())),
            Some(blank)
        );
    }

    #[test]
    fn each_new_file_gets_its_own_window() {
        let app = app_with_manager();
        let (a, b) = (PathBuf::from("/docs/a.md"), PathBuf::from("/docs/b.md"));

        open_or_focus_paths(app.handle(), vec![a.clone(), b.clone()]);

        let manager = app.state::<window_manager::WindowManager>();
        assert_eq!(manager.window_count(), 2);
        assert_ne!(
            manager.find_by_doc(&DocId::Local(a.clone())),
            manager.find_by_doc(&DocId::Local(b.clone()))
        );
    }

    fn dir_with(name: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(name);
        std::fs::write(&file, "# hi").unwrap();
        let canonical = file.canonicalize().unwrap();
        (dir, canonical)
    }

    #[test]
    fn relative_path_resolves_against_given_cwd_not_process_cwd() {
        let (dir, file) = dir_with("notes.md");
        assert_eq!(resolve_file_path("notes.md", dir.path()), Some(file));
    }

    #[test]
    fn relative_path_missing_from_cwd_is_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(resolve_file_path("notes.md", dir.path()), None);
    }

    #[test]
    fn absolute_path_ignores_cwd() {
        let (_dir, file) = dir_with("notes.md");
        let arg = file.to_string_lossy().into_owned();
        assert_eq!(resolve_file_path(&arg, Path::new("/")), Some(file));
    }

    #[test]
    fn file_url_is_percent_decoded() {
        let (_dir, file) = dir_with("My Notes.md");
        let url = tauri::Url::from_file_path(&file).unwrap().to_string();
        assert!(url.contains("%20"), "{url}");
        assert_eq!(resolve_file_path(&url, Path::new("/")), Some(file));
    }

    #[test]
    fn flags_are_skipped() {
        assert_eq!(resolve_file_path("-psn_0_12345", Path::new("/")), None);
        assert_eq!(resolve_file_path("--verbose", Path::new("/")), None);
    }

    #[test]
    fn cli_paths_skips_the_binary_and_resolves_against_cwd() {
        let (dir, file) = dir_with("notes.md");
        // argv[0] is skipped even when it names an existing file.
        let argv = vec![file.to_string_lossy().into_owned(), "notes.md".to_owned()];
        assert_eq!(cli_paths(argv, dir.path()), vec![file]);
    }
}
