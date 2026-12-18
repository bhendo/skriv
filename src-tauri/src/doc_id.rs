//! Where a window's document lives (#180, ADR-009). The page carries a
//! document as one string: a local path, or `s3://bucket/key` for an object
//! in S3. Local paths are validated by `ValidatedPath`; S3 locations are
//! parsed here, without I/O.

use std::fmt;
use std::path::{Path, PathBuf};

const S3_SCHEME: &str = "s3://";

/// A window's document: a canonical local path, or an S3 object.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocId {
    Local(PathBuf),
    S3(S3Uri),
}

impl fmt::Display for DocId {
    /// The form the page uses and recents store.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DocId::Local(path) => f.write_str(&path.to_string_lossy()),
            DocId::S3(uri) => uri.fmt(f),
        }
    }
}

/// Whether a document string names an S3 object rather than a local path.
pub fn is_s3(doc: &str) -> bool {
    doc.starts_with(S3_SCHEME)
}

/// Bucket names are passed to the SDK, which encodes them, so the check only
/// keeps out what can't be a bucket. It allows the uppercase letters and
/// underscores of legacy us-east-1 buckets, which today's naming rules forbid.
fn validate_bucket(bucket: &str) -> Result<(), String> {
    let valid = (3..=255).contains(&bucket.len())
        && bucket
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if valid {
        Ok(())
    } else {
        Err(format!("'{}' is not a valid S3 bucket name", bucket))
    }
}

/// Split `s3://bucket/rest` into the bucket and `rest` ("" when absent).
fn split_s3(location: &str) -> Result<(&str, &str), String> {
    let rest = location
        .strip_prefix(S3_SCHEME)
        .ok_or_else(|| format!("'{}' is not an s3:// location", location))?;
    let (bucket, path) = rest.split_once('/').unwrap_or((rest, ""));
    validate_bucket(bucket)?;
    Ok((bucket, path))
}

/// A markdown object in S3. Keys are used as written: S3 has no
/// directories, so `a//b.md` and `a/b.md` are different objects.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3Uri {
    pub bucket: String,
    pub key: String,
}

impl S3Uri {
    /// Parse a document string the page sent. `Ok(None)` when it is not an
    /// S3 location; an error when it is one but names no markdown object.
    pub fn from_doc(doc: &str) -> Result<Option<Self>, String> {
        if !is_s3(doc) {
            return Ok(None);
        }
        let (bucket, key) = split_s3(doc)?;
        crate::validated_path::validate_extension(Path::new(key))?;
        Ok(Some(Self {
            bucket: bucket.to_owned(),
            key: key.to_owned(),
        }))
    }

    /// The "folder" the object sits in: its key up to the last `/`.
    pub fn folder(&self) -> S3Folder {
        let prefix = self.key.rfind('/').map_or("", |i| &self.key[..=i]);
        S3Folder {
            bucket: self.bucket.clone(),
            prefix: prefix.to_owned(),
        }
    }
}

impl fmt::Display for S3Uri {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}/{}", S3_SCHEME, self.bucket, self.key)
    }
}

/// A key prefix to list, ending in `/` unless it is the bucket's root ("").
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3Folder {
    pub bucket: String,
    pub prefix: String,
}

impl S3Folder {
    /// Parse `s3://bucket`, `s3://bucket/` or `s3://bucket/some/prefix[/]`.
    pub fn parse(location: &str) -> Result<Self, String> {
        let (bucket, path) = split_s3(location)?;
        let prefix = if path.is_empty() || path.ends_with('/') {
            path.to_owned()
        } else {
            format!("{}/", path)
        };
        Ok(Self {
            bucket: bucket.to_owned(),
            prefix,
        })
    }

    /// The `s3://` location of `key` (an object or a sub-prefix) in this bucket.
    pub fn location_of(&self, key: &str) -> String {
        format!("{}{}/{}", S3_SCHEME, self.bucket, key)
    }

    /// This folder's own `s3://` location.
    pub fn location(&self) -> String {
        self.location_of(&self.prefix)
    }

    /// What to call the folder: its prefix's last segment, or the bucket at
    /// the bucket's root.
    pub fn name(&self) -> &str {
        self.prefix
            .split('/')
            .rfind(|segment| !segment.is_empty())
            .unwrap_or(&self.bucket)
    }

    /// The folder above this one; None at the bucket's root.
    pub fn parent(&self) -> Option<Self> {
        let inner = self.prefix.strip_suffix('/')?;
        let prefix = inner.rfind('/').map_or("", |i| &inner[..=i]);
        Some(Self {
            bucket: self.bucket.clone(),
            prefix: prefix.to_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn uri(doc: &str) -> S3Uri {
        S3Uri::from_doc(doc).unwrap().unwrap()
    }

    #[test]
    fn local_paths_are_not_s3() {
        assert_eq!(S3Uri::from_doc("/docs/a.md"), Ok(None));
        assert_eq!(S3Uri::from_doc("C:\\docs\\a.md"), Ok(None));
    }

    #[test]
    fn parses_bucket_and_key() {
        let parsed = uri("s3://my-bucket/notes/today.md");
        assert_eq!(parsed.bucket, "my-bucket");
        assert_eq!(parsed.key, "notes/today.md");
        assert_eq!(parsed.to_string(), "s3://my-bucket/notes/today.md");
    }

    #[test]
    fn keys_keep_unusual_characters() {
        let parsed = uri("s3://b.example/dir with space/#1 ünïcode.markdown");
        assert_eq!(parsed.key, "dir with space/#1 ünïcode.markdown");
    }

    #[test]
    fn rejects_non_markdown_keys() {
        for doc in [
            "s3://bucket/notes.txt",
            "s3://bucket/",
            "s3://bucket",
            "s3://bucket/.md",
        ] {
            assert!(S3Uri::from_doc(doc).is_err(), "{doc}");
        }
    }

    #[test]
    fn rejects_bad_bucket_names() {
        for doc in [
            "s3:///a.md",
            "s3://ab/a.md",
            "s3://bad?bucket/a.md",
            "s3://b%2Fc/a.md",
        ] {
            assert!(S3Uri::from_doc(doc).is_err(), "{doc}");
        }
        // Legacy us-east-1 names may hold uppercase letters and underscores.
        assert!(S3Uri::from_doc("s3://Legacy_Bucket/a.md").is_ok());
    }

    #[test]
    fn folder_is_the_key_up_to_the_last_slash() {
        assert_eq!(uri("s3://bucket/a/b/c.md").folder().prefix, "a/b/");
        assert_eq!(uri("s3://bucket/c.md").folder().prefix, "");
    }

    #[test]
    fn folder_parse_normalizes_the_trailing_slash() {
        let root = S3Folder::parse("s3://bucket").unwrap();
        assert_eq!((root.bucket.as_str(), root.prefix.as_str()), ("bucket", ""));
        assert_eq!(S3Folder::parse("s3://bucket/").unwrap().prefix, "");
        assert_eq!(S3Folder::parse("s3://bucket/a/b").unwrap().prefix, "a/b/");
        assert_eq!(S3Folder::parse("s3://bucket/a/b/").unwrap().prefix, "a/b/");
        assert!(S3Folder::parse("/local/dir").is_err());
    }

    #[test]
    fn folder_parent_stops_at_the_bucket_root() {
        let folder = S3Folder::parse("s3://bucket/a/b/").unwrap();
        assert_eq!(folder.location(), "s3://bucket/a/b/");
        assert_eq!(folder.name(), "b");

        let above = folder.parent().unwrap();
        assert_eq!(above.location(), "s3://bucket/a/");
        let root = above.parent().unwrap();
        assert_eq!(root.location(), "s3://bucket/");
        assert_eq!(root.name(), "bucket");
        assert_eq!(root.parent(), None);
    }

    // Keys are verbatim, so `a//` sits under `a/` and is not the same folder.
    #[test]
    fn folder_parent_keeps_empty_segments() {
        let folder = uri("s3://bucket/a//c.md").folder();
        assert_eq!(folder.prefix, "a//");
        assert_eq!(folder.name(), "a");
        assert_eq!(folder.parent().unwrap().prefix, "a/");
    }

    #[test]
    fn doc_id_displays_as_the_page_sends_it() {
        let local = DocId::Local(PathBuf::from("/docs/a.md"));
        assert_eq!(local.to_string(), "/docs/a.md");
        let s3 = DocId::S3(uri("s3://bucket/a.md"));
        assert_eq!(s3.to_string(), "s3://bucket/a.md");
        assert_ne!(local, s3);
    }
}
