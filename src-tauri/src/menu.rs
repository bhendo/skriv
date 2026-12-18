use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder,
};
use tauri::{Emitter, Manager, Wry};

/// Handle to the File ▸ Auto Save checkbox, managed in app state so the
/// frontend (which owns the preference) can mirror it via
/// `sync_auto_save_menu`. Menu items are Send + Sync; mutations dispatch to
/// the main thread internally.
pub struct AutoSaveMenuItem(pub CheckMenuItem<Wry>);

/// Reflect the frontend-owned auto-save preference in the menu checkbox.
/// Called on every window load and after each toggle; idempotent.
#[tauri::command]
pub fn sync_auto_save_menu(
    item: tauri::State<'_, AutoSaveMenuItem>,
    enabled: bool,
) -> Result<(), String> {
    item.0.set_checked(enabled).map_err(|e| e.to_string())
}

/// Attach an accelerator only on macOS. There, WKWebView sees the keydown
/// first and useKeyboardShortcuts' preventDefault suppresses the menu key
/// equivalent (verified: while source mode sat on Cmd+M, Cmd+M toggled it
/// instead of Window ▸ Minimize, #157), so the accelerator serves as the
/// menu hint plus a fallback when the webview doesn't claim the key. On
/// Windows/Linux accelerator interception order differs per backend, so menu
/// items carry no accelerators there and the webview hook alone handles keys
/// — no double-firing on any platform.
#[cfg(target_os = "macos")]
fn accel(item: MenuItemBuilder, keys: &str) -> MenuItemBuilder {
    item.accelerator(keys)
}

#[cfg(not(target_os = "macos"))]
fn accel(item: MenuItemBuilder, _keys: &str) -> MenuItemBuilder {
    item
}

/// Send a menu event to the focused window's webview, which owns the editor
/// state needed to handle it. Must be emit_to + a window-scoped listener on
/// the JS side: plain emit broadcasts, and globally-registered JS listeners
/// receive every event regardless of the emit target.
fn emit_to_focused(app: &tauri::AppHandle, event: &str) {
    let windows = app.webview_windows();
    if let Some(win) = windows.values().find(|w| w.is_focused().unwrap_or(false)) {
        let _ = app.emit_to(win.label(), event, ());
    }
}

/// Build the native application menu. Must run in setup (main thread).
pub fn init(app: &tauri::App) -> tauri::Result<()> {
    let handle = app.handle();

    // Not the predefined Quit: on macOS that sends terminate: straight to
    // NSApplication, and tao has no applicationShouldTerminate hook, so the
    // app exited without asking any window to save (#138).
    let quit = accel(
        MenuItemBuilder::with_id("quit", "Quit Skriv"),
        "CmdOrCtrl+Q",
    )
    .build(handle)?;
    let app_menu = SubmenuBuilder::new(handle, "Skriv")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;

    let new_window = accel(
        MenuItemBuilder::with_id("new-window", "New Window"),
        "CmdOrCtrl+N",
    )
    .build(handle)?;
    let open = accel(MenuItemBuilder::with_id("open", "Open…"), "CmdOrCtrl+O").build(handle)?;
    let open_s3 = accel(
        MenuItemBuilder::with_id("open-s3", "Open from S3…"),
        "CmdOrCtrl+Shift+O",
    )
    .build(handle)?;
    let save = accel(MenuItemBuilder::with_id("save", "Save"), "CmdOrCtrl+S").build(handle)?;
    let save_as = accel(
        MenuItemBuilder::with_id("save-as", "Save As…"),
        "CmdOrCtrl+Shift+S",
    )
    .build(handle)?;
    // Checked is a placeholder: the preference lives in the frontend
    // (localStorage), which pushes the real state via sync_auto_save_menu on
    // window load and after each toggle.
    let auto_save = CheckMenuItemBuilder::with_id("toggle-auto-save", "Auto Save")
        .checked(true)
        .build(handle)?;

    let file_menu = SubmenuBuilder::new(handle, "File")
        .item(&new_window)
        .item(&open)
        .item(&open_s3)
        .separator()
        .item(&save)
        .item(&save_as)
        .item(&auto_save)
        .separator()
        .close_window()
        .build()?;

    app.manage(AutoSaveMenuItem(auto_save));

    let find = accel(MenuItemBuilder::with_id("find", "Find…"), "CmdOrCtrl+F").build(handle)?;
    // Cmd+Alt+F is the macOS convention for replace (Cmd+H belongs to Hide);
    // the webview hook claims the same chord, so the accelerator is the menu
    // hint plus fallback like every other item here.
    let replace = accel(
        MenuItemBuilder::with_id("replace", "Find and Replace…"),
        "CmdOrCtrl+Alt+F",
    )
    .build(handle)?;

    // Replacing the default menu removes the stock Edit menu; without these
    // items Cmd+C/V/X/Z stop working in the webview on macOS.
    let edit_menu = SubmenuBuilder::new(handle, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&find)
        .item(&replace)
        .build()?;

    let toggle_source_mode = accel(
        MenuItemBuilder::with_id("toggle-source-mode", "Toggle Source Mode"),
        "CmdOrCtrl+/",
    )
    .build(handle)?;
    // ⌃⌘S, macOS's Show Sidebar key: ⌘B is bold in the editor (#156).
    let toggle_files = accel(
        MenuItemBuilder::with_id("toggle-files", "Toggle Files"),
        "Ctrl+Cmd+S",
    )
    .build(handle)?;
    let toggle_outline = accel(
        MenuItemBuilder::with_id("toggle-outline", "Toggle Outline"),
        "CmdOrCtrl+Shift+L",
    )
    .build(handle)?;
    let view_menu = SubmenuBuilder::new(handle, "View")
        .item(&toggle_source_mode)
        .separator()
        .item(&toggle_files)
        .item(&toggle_outline)
        .build()?;

    let window_menu = SubmenuBuilder::new(handle, "Window")
        .minimize()
        .separator()
        .fullscreen()
        .build()?;
    #[cfg(target_os = "macos")]
    window_menu.set_as_windows_menu_for_nsapp()?;

    let keyboard_shortcuts =
        MenuItemBuilder::with_id("keyboard-shortcuts", "Keyboard Shortcuts").build(handle)?;
    let help_menu = SubmenuBuilder::new(handle, "Help")
        .item(&keyboard_shortcuts)
        .build()?;
    #[cfg(target_os = "macos")]
    help_menu.set_as_help_menu_for_nsapp()?;

    let menu = MenuBuilder::new(handle)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&view_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()?;

    app.set_menu(menu)?;

    app.on_menu_event(|app, event| match event.id().as_ref() {
        // New Window needs no frontend state — go straight to window creation.
        "new-window" => {
            let _ = app
                .state::<crate::window_manager::WindowManager>()
                .open_window(app, None);
        }
        "quit" => crate::request_quit(app),
        "open" => emit_to_focused(app, "menu-open"),
        "open-s3" => emit_to_focused(app, "menu-open-s3"),
        "save" => emit_to_focused(app, "menu-save"),
        "save-as" => emit_to_focused(app, "menu-save-as"),
        // muda auto-toggles the checkbox on click; the frontend flips the
        // stored preference and pushes the authoritative state back.
        "toggle-auto-save" => emit_to_focused(app, "menu-toggle-auto-save"),
        "toggle-source-mode" => emit_to_focused(app, "menu-toggle-source-mode"),
        "toggle-files" => emit_to_focused(app, "menu-toggle-files"),
        "toggle-outline" => emit_to_focused(app, "menu-toggle-outline"),
        "find" => emit_to_focused(app, "menu-find"),
        "replace" => emit_to_focused(app, "menu-replace"),
        "keyboard-shortcuts" => emit_to_focused(app, "menu-keyboard-shortcuts"),
        _ => {}
    });

    Ok(())
}
