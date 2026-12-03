//! Keeps app windows on the app (#129, ADR-007). Following a link in the
//! webview replaces the editor, and unsaved edits with it: a mermaid
//! `click X href` node renders as an SVG `<a>` that does exactly that. The
//! page opens links itself (Mod-click, through the opener plugin), so any
//! navigation that slips past it is cancelled here, not followed.

use tauri::{AppHandle, Url};

/// Whether `url` is the app's own page. Mirrors Tauri's private
/// `Webview::is_local_url` (tauri 2.10 `src/webview/mod.rs`): the `tauri`
/// protocol (macOS, Linux), `http(s)://tauri.localhost` (Windows), or the
/// dev server when Tauri serves from it.
fn is_app_page(url: &Url, dev_url: Option<&Url>) -> bool {
    url.scheme() == "tauri"
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
        || dev_url.is_some_and(|dev| dev.origin() == url.origin())
}

/// `on_navigation` policy: only the app's own page may load.
pub fn allow_navigation<R: tauri::Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
    let dev_url = if tauri::is_dev() {
        app.config().build.dev_url.as_ref()
    } else {
        None
    };
    is_app_page(url, dev_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn app_pages_load() {
        let dev = url("http://localhost:1420");
        for page in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/",
            "http://localhost:1420/",
        ] {
            assert!(is_app_page(&url(page), Some(&dev)), "{page}");
        }
    }

    #[test]
    fn everything_else_is_cancelled() {
        let dev = url("http://localhost:1420");
        for other in [
            "https://example.test/",
            "http://localhost:3000/",
            // Tauri's other protocols on Windows, e.g. the asset protocol
            "http://asset.localhost/image.png",
            "mailto:me@example.test",
            "file:///etc/hosts",
            "about:blank",
        ] {
            assert!(!is_app_page(&url(other), Some(&dev)), "{other}");
        }
    }

    #[test]
    fn dev_server_is_foreign_outside_dev_mode() {
        assert!(!is_app_page(&url("http://localhost:1420/"), None));
    }
}
