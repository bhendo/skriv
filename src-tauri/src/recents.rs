use crate::doc_id::{is_s3, DocId};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

const MAX_RECENTS: usize = 15;

/// Persistent most-recent-first list of opened documents, stored as a JSON
/// array of the strings the page uses: local paths and `s3://` locations.
/// Owns its own mutex; never hold it while touching other managed state
/// (WindowManager) to avoid lock-ordering issues.
pub struct RecentsStore {
    file: PathBuf,
    entries: Mutex<Vec<String>>,
}

impl RecentsStore {
    /// Load the store from `file`. Any read or parse error yields an empty list.
    pub fn load(file: PathBuf) -> Self {
        let entries = std::fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default();
        Self {
            file,
            entries: Mutex::new(entries),
        }
    }

    /// Move `doc` to the front of the list (local paths are
    /// pre-canonicalized by ValidatedPath). Returns true if the list changed.
    pub fn add(&self, doc: &str) -> bool {
        let mut entries = self.entries.lock().unwrap();
        if entries.first().map(String::as_str) == Some(doc) {
            return false;
        }
        entries.retain(|p| p != doc);
        entries.insert(0, doc.to_owned());
        entries.truncate(MAX_RECENTS);
        self.save(&entries);
        true
    }

    /// Most-recent-first list, pruned of local files that no longer exist.
    /// S3 entries stay: checking them would cost a request each. The
    /// exists() checks run on a snapshot, outside the lock: one stale entry
    /// on an unreachable mount can take seconds, and record_open must not
    /// wait behind it (#119).
    pub fn list(&self) -> Vec<String> {
        let snapshot = self.entries.lock().unwrap().clone();
        let gone: Vec<String> = snapshot
            .into_iter()
            .filter(|p| !is_s3(p) && !Path::new(p).exists())
            .collect();

        let mut entries = self.entries.lock().unwrap();
        if !gone.is_empty() {
            entries.retain(|p| !gone.contains(p));
            self.save(&entries);
        }
        entries.clone()
    }

    /// Best-effort persistence; errors are ignored.
    fn save(&self, entries: &[String]) {
        if let Ok(json) = serde_json::to_string(entries) {
            let _ = std::fs::write(&self.file, json);
        }
    }
}

/// Record a successful open (or Save As) and notify every window when the
/// list changed. Runs on a blocking-task thread so the recording I/O and the
/// prune sweep never sit on the file-open response path; the event carries
/// the pruned list so windows don't each round-trip get_recent_files.
pub fn record_open(app: &tauri::AppHandle, doc: &DocId) {
    let app = app.clone();
    let doc = doc.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<RecentsStore>();
        if store.add(&doc) {
            let _ = app.emit("recents-changed", store.list());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn store_in(dir: &tempfile::TempDir) -> RecentsStore {
        RecentsStore::load(dir.path().join("recents.json"))
    }

    #[test]
    fn add_moves_existing_entry_to_front() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        assert!(store.add("/a.md"));
        assert!(store.add("/b.md"));
        assert!(store.add("/a.md"));

        let entries = store.entries.lock().unwrap();
        assert_eq!(*entries, vec!["/a.md", "/b.md"]);
    }

    #[test]
    fn add_returns_false_when_already_front() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        assert!(store.add("/a.md"));
        assert!(!store.add("/a.md"));
    }

    #[test]
    fn add_caps_at_max_recents() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        for i in 0..(MAX_RECENTS + 5) {
            store.add(&format!("/file-{}.md", i));
        }
        assert_eq!(store.entries.lock().unwrap().len(), MAX_RECENTS);
    }

    #[test]
    fn list_prunes_deleted_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);

        let existing = dir.path().join("exists.md");
        fs::write(&existing, "").unwrap();
        store.add("/deleted/gone.md");
        store.add(&existing.to_string_lossy());

        let listed = store.list();
        assert_eq!(listed, vec![existing.to_string_lossy().into_owned()]);
        // Prune also persisted
        assert_eq!(store.entries.lock().unwrap().len(), 1);
    }

    // #180: an S3 entry is not a local file, so the exists() sweep must
    // leave it alone.
    #[test]
    fn list_keeps_s3_entries() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        store.add("s3://bucket/notes/a.md");
        store.add("/deleted/gone.md");

        assert_eq!(store.list(), vec!["s3://bucket/notes/a.md"]);
    }

    // Entries were stored as serialized PathBufs; the strings read the same.
    #[test]
    fn loads_entries_saved_as_paths() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recents.json");
        let saved = vec![PathBuf::from("/a.md"), PathBuf::from("/b.md")];
        fs::write(&file, serde_json::to_string(&saved).unwrap()).unwrap();

        let store = RecentsStore::load(file);
        assert_eq!(*store.entries.lock().unwrap(), vec!["/a.md", "/b.md"]);
    }

    #[test]
    fn save_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recents.json");
        let store = RecentsStore::load(file.clone());
        store.add("/a.md");
        store.add("/b.md");

        let reloaded = RecentsStore::load(file);
        let entries = reloaded.entries.lock().unwrap();
        assert_eq!(*entries, vec!["/b.md", "/a.md"]);
    }

    #[test]
    fn load_corrupt_json_yields_empty() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recents.json");
        fs::write(&file, "{not json").unwrap();
        let store = RecentsStore::load(file);
        assert!(store.entries.lock().unwrap().is_empty());
    }

    #[test]
    fn load_missing_file_yields_empty() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        assert!(store.entries.lock().unwrap().is_empty());
    }
}
