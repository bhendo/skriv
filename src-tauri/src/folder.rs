//! One level of a folder, local or in S3 (#183, ADR-010): what the Files
//! panel and the Open from S3 browser list. Listing a folder reads names
//! only, and never adds to the asset scope.

use crate::validated_path::ValidatedPath;
use std::path::Path;

#[derive(Debug, serde::Serialize)]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
}

/// What a folder holds: its sub-folders and markdown files, each sorted
/// case-insensitively by name.
#[derive(Debug, serde::Serialize)]
pub struct FolderListing {
    /// The folder listed: a canonical directory, or `s3://bucket/prefix/`.
    pub location: String,
    /// What to call it: its last segment, the bucket at a bucket's root, or
    /// the location itself at the disk root.
    pub name: String,
    /// The folders above, nearest first, up to the disk root or the bucket's
    /// root, where there are none. With these the page tells whether one
    /// folder holds another without taking a location apart (#185).
    pub ancestors: Vec<String>,
    pub folders: Vec<DirEntryInfo>,
    pub files: Vec<DirEntryInfo>,
    /// An S3 folder too large to read whole: the lists are incomplete.
    pub truncated: bool,
}

impl FolderListing {
    /// Put both lists in the order every listing has: by name, ignoring case.
    pub fn sorted(mut self) -> Self {
        self.folders.sort_by_cached_key(|f| f.name.to_lowercase());
        self.files.sort_by_cached_key(|f| f.name.to_lowercase());
        self
    }
}

/// List the local directory the page names.
pub fn list_local(location: &str) -> Result<FolderListing, String> {
    let dir = Path::new(location)
        .canonicalize()
        .map_err(|e| read_error(Path::new(location), e))?;
    list_canonical(&dir)
}

/// List the directory a local markdown document sits in. ValidatedPath has
/// made the document's path canonical, so its parent is too.
pub fn list_beside(document: &str) -> Result<FolderListing, String> {
    let validated = ValidatedPath::new(document)?;
    let dir = validated
        .as_path()
        .parent()
        .ok_or("File has no parent directory")?;
    list_canonical(dir)
}

/// List `dir`, which must already be canonical: the entries' paths are built
/// on it, and the page matches them against the open document's path.
fn list_canonical(dir: &Path) -> Result<FolderListing, String> {
    let entries = std::fs::read_dir(dir).map_err(|e| read_error(dir, e))?;

    let (mut folders, mut files) = (Vec::new(), Vec::new());
    for entry in entries.filter_map(Result::ok) {
        // The listing already holds the type; metadata() would stat each
        // entry. It doesn't follow symlinks, so a link is in neither list.
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        let list = if file_type.is_dir() {
            &mut folders
        } else if file_type.is_file() && crate::validated_path::has_markdown_extension(&path) {
            &mut files
        } else {
            continue;
        };
        list.push(DirEntryInfo {
            name: entry.file_name().to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
        });
    }

    let location = dir.to_string_lossy().into_owned();
    Ok(FolderListing {
        name: dir
            .file_name()
            .map_or_else(|| location.clone(), |n| n.to_string_lossy().into_owned()),
        ancestors: dir
            .ancestors()
            .skip(1)
            .map(|above| above.to_string_lossy().into_owned())
            .collect(),
        location,
        folders,
        files,
        truncated: false,
    }
    .sorted())
}

fn read_error(dir: &Path, err: std::io::Error) -> String {
    format!("Failed to read directory '{}': {}", dir.display(), err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn names(entries: &[DirEntryInfo]) -> Vec<&str> {
        entries.iter().map(|e| e.name.as_str()).collect()
    }

    #[test]
    fn splits_folders_from_markdown_files_and_sorts_both() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("Beta.md"), "").unwrap();
        fs::write(dir.path().join("alpha.markdown"), "").unwrap();
        fs::write(dir.path().join("notes.txt"), "").unwrap();
        fs::create_dir(dir.path().join("Zeta")).unwrap();
        fs::create_dir(dir.path().join("drafts")).unwrap();
        // A folder is a folder whatever its name ends in.
        fs::create_dir(dir.path().join("subdir.md")).unwrap();

        let listing = list_local(&dir.path().to_string_lossy()).unwrap();
        assert_eq!(names(&listing.folders), ["drafts", "subdir.md", "Zeta"]);
        assert_eq!(names(&listing.files), ["alpha.markdown", "Beta.md"]);
        assert!(!listing.truncated);
    }

    // Dot-directories are ordinary directories (#96, ADR-005), listed and
    // listable like any other.
    #[test]
    fn lists_dot_folders() {
        let dir = tempfile::tempdir().unwrap();
        let dot_dir = dir.path().join(".config");
        fs::create_dir(&dot_dir).unwrap();
        fs::write(dot_dir.join("notes.md"), "").unwrap();

        let listing = list_local(&dir.path().to_string_lossy()).unwrap();
        assert_eq!(names(&listing.folders), [".config"]);

        let inside = list_local(&listing.folders[0].path).unwrap();
        assert_eq!(names(&inside.files), ["notes.md"]);
        assert_eq!(inside.name, ".config");
    }

    // The page matches entry paths against the open document's canonical
    // path, and goes up through `ancestors` without path arithmetic of its own.
    #[test]
    fn location_ancestors_and_paths_are_canonical() {
        let dir = tempfile::tempdir().unwrap();
        let canonical = dir.path().canonicalize().unwrap();
        let sub = canonical.join("sub");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("a.md"), "").unwrap();

        let roundabout = dir.path().join("sub").join("..").join("sub");
        let listing = list_local(&roundabout.to_string_lossy()).unwrap();
        assert_eq!(listing.location, sub.to_string_lossy());
        assert_eq!(listing.name, "sub");
        // Nearest first, each one the location its own listing has, and the
        // last the disk root (#185).
        let above: Vec<String> = canonical
            .ancestors()
            .map(|dir| dir.to_string_lossy().into_owned())
            .collect();
        assert_eq!(listing.ancestors, above);
        assert_eq!(
            list_local(&listing.ancestors[0]).unwrap().location,
            listing.ancestors[0]
        );
        assert_eq!(listing.files[0].path, sub.join("a.md").to_string_lossy());
    }

    #[cfg(unix)]
    #[test]
    fn the_disk_root_has_nothing_above() {
        let listing = list_local("/").unwrap();
        assert_eq!(listing.location, "/");
        assert_eq!(listing.name, "/");
        assert!(listing.ancestors.is_empty());
    }

    // file_type() doesn't follow links: a linked folder could loop, and a
    // linked file's path wouldn't be the canonical one its document has.
    #[cfg(unix)]
    #[test]
    fn leaves_out_symlinks() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("real")).unwrap();
        fs::write(dir.path().join("real.md"), "").unwrap();
        symlink(dir.path().join("real"), dir.path().join("link")).unwrap();
        symlink(dir.path().join("real.md"), dir.path().join("link.md")).unwrap();

        let listing = list_local(&dir.path().to_string_lossy()).unwrap();
        assert_eq!(names(&listing.folders), ["real"]);
        assert_eq!(names(&listing.files), ["real.md"]);
    }

    #[test]
    fn list_beside_lists_the_documents_folder() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("Beta.md"), "").unwrap();
        fs::create_dir(dir.path().join("drafts")).unwrap();
        let open_file = dir.path().join("current.md");
        fs::write(&open_file, "# open").unwrap();

        let listing = list_beside(&open_file.to_string_lossy()).unwrap();
        let canonical = dir.path().canonicalize().unwrap();
        assert_eq!(listing.location, canonical.to_string_lossy());
        assert_eq!(names(&listing.folders), ["drafts"]);
        assert_eq!(names(&listing.files), ["Beta.md", "current.md"]);
        // The page highlights the open document by its path.
        assert_eq!(
            listing.files[1].path,
            canonical.join("current.md").to_string_lossy()
        );
    }

    // Only a markdown document names a folder this way: the extension
    // allowlist still applies to the document.
    #[test]
    fn list_beside_needs_a_markdown_document() {
        let dir = tempfile::tempdir().unwrap();
        let other = dir.path().join("notes.txt");
        fs::write(&other, "").unwrap();
        assert!(list_beside(&other.to_string_lossy()).is_err());
        assert!(list_beside("/nonexistent/file.md").is_err());
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let err = list_local("/nonexistent/dir").unwrap_err();
        assert!(err.contains("Failed to read directory '/nonexistent/dir'"));
    }

    #[test]
    fn a_file_is_not_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.md");
        fs::write(&file, "").unwrap();
        assert!(list_local(&file.to_string_lossy()).is_err());
    }
}
