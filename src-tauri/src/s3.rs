//! Markdown documents in S3 (#180, ADR-009), read-only for now (#181).
//!
//! Credentials come from the AWS default chain (config and credentials
//! files, SSO, env) for the profile chosen in the app: an app launched from
//! Finder never sees the shell's `AWS_PROFILE`. S3 calls are async on
//! Tauri's tokio runtime rather than going through `blocking_io`.

use crate::doc_id::{S3Folder, S3Uri};
use crate::folder::{DirEntryInfo, FolderListing};
use aws_config::environment::region::EnvironmentVariableRegionProvider;
use aws_config::meta::region::RegionProviderChain;
use aws_config::profile::ProfileFileRegionProvider;
use aws_config::{BehaviorVersion, Region, SdkConfig};
use aws_sdk_s3::error::{DisplayErrorContext, ProvideErrorMetadata, SdkError};
use aws_sdk_s3::Client;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Emitter;

/// The largest object Skriv opens. A mistaken key could otherwise pull
/// gigabytes over the network into the editor.
const MAX_OBJECT_BYTES: usize = 20 * 1024 * 1024;
/// Pages of up to 1000 keys each that a listing reads before it stops.
const MAX_LIST_PAGES: usize = 10;
/// How often an open document's ETag is checked for remote changes.
const POLL_INTERVAL: Duration = Duration::from_secs(30);
/// For a profile that names no region. Requests still go to each bucket's own
/// region, which `bucket_region` finds.
const FALLBACK_REGION: &str = "us-east-1";

/// Error text for the page: a service error's code and message, else the
/// whole error chain, which carries what the credential providers said
/// (an expired SSO session, a missing profile).
fn describe<E, R>(err: &SdkError<E, R>) -> String
where
    E: ProvideErrorMetadata + std::error::Error + 'static,
    R: std::fmt::Debug,
{
    if let Some(code) = err.code() {
        return match err.message() {
            Some(message) => format!("{}: {}", code, message),
            None => code.to_owned(),
        };
    }
    DisplayErrorContext(err).to_string()
}

#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Settings {
    profile: Option<String>,
}

#[derive(Default)]
struct ClientState {
    /// None lets the default chain pick (`AWS_PROFILE`, else `default`).
    profile: Option<String>,
    config: Option<SdkConfig>,
    /// One client per bucket, each in its bucket's region.
    clients: HashMap<String, Client>,
}

/// The chosen AWS profile, persisted in the app's config dir, and the S3
/// clients made with it. Locks are never held across an await: a lookup
/// that misses builds outside the lock, and its result is kept only if the
/// profile didn't change meanwhile.
pub struct S3Clients {
    settings_file: PathBuf,
    state: Mutex<ClientState>,
}

impl S3Clients {
    pub fn load(settings_file: PathBuf) -> Self {
        let settings: Settings = std::fs::read_to_string(&settings_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self {
            settings_file,
            state: Mutex::new(ClientState {
                profile: settings.profile,
                ..ClientState::default()
            }),
        }
    }

    pub fn profile(&self) -> Option<String> {
        self.state.lock().unwrap().profile.clone()
    }

    /// Switch profiles, dropping every client made with the old one.
    pub fn set_profile(&self, profile: Option<String>) -> Result<(), String> {
        let settings = Settings { profile };
        let json = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
        std::fs::write(&self.settings_file, json)
            .map_err(|e| format!("Failed to save the AWS profile: {}", e))?;
        *self.state.lock().unwrap() = ClientState {
            profile: settings.profile,
            ..ClientState::default()
        };
        Ok(())
    }

    /// The shared config for the current profile, loaded on first use. Its
    /// credentials provider and cache are shared by every client made from it.
    async fn config(&self) -> (Option<String>, SdkConfig) {
        let (profile, cached) = {
            let state = self.state.lock().unwrap();
            (state.profile.clone(), state.config.clone())
        };
        if let Some(config) = cached {
            return (profile, config);
        }
        // The default region chain ends at the EC2 metadata service, which
        // a laptop answers only after seconds of retries; FALLBACK_REGION
        // stands in for it.
        let mut from_profile = ProfileFileRegionProvider::builder();
        let mut loader = aws_config::defaults(BehaviorVersion::latest());
        if let Some(name) = &profile {
            from_profile = from_profile.profile_name(name);
            loader = loader.profile_name(name);
        }
        let region = RegionProviderChain::first_try(EnvironmentVariableRegionProvider::new())
            .or_else(from_profile.build())
            .or_else(Region::from_static(FALLBACK_REGION));
        let config = loader.region(region).load().await;
        let mut state = self.state.lock().unwrap();
        if state.profile == profile {
            state.config = Some(config.clone());
        }
        (profile, config)
    }

    /// A client for calls that belong to no bucket (listing buckets).
    pub async fn any_region(&self) -> Client {
        Client::new(&self.config().await.1)
    }

    /// A client for `bucket`, in the bucket's region.
    pub async fn for_bucket(&self, bucket: &str) -> Result<Client, String> {
        if let Some(client) = self.state.lock().unwrap().clients.get(bucket) {
            return Ok(client.clone());
        }
        let (profile, config) = self.config().await;
        let probe = Client::new(&config);
        let client = match bucket_region(&probe, bucket).await? {
            Some(region) if Some(region.as_str()) != config.region().map(|r| r.as_ref()) => {
                let conf = aws_sdk_s3::config::Builder::from(&config)
                    .region(Region::new(region))
                    .build();
                Client::from_conf(conf)
            }
            _ => probe,
        };
        let mut state = self.state.lock().unwrap();
        if state.profile == profile {
            state.clients.insert(bucket.to_owned(), client.clone());
        }
        Ok(client)
    }
}

/// The region `bucket` lives in. A request to the wrong regional endpoint
/// fails (301) without following the redirect, so every bucket is asked
/// first. S3 names the region in `x-amz-bucket-region` on a redirect or a
/// 403 as well as on success. None when it can't tell: the caller keeps its
/// region, and the real request reports whatever is wrong.
async fn bucket_region(client: &Client, bucket: &str) -> Result<Option<String>, String> {
    let err = match client.head_bucket().bucket(bucket).send().await {
        Ok(out) => return Ok(out.bucket_region().map(str::to_owned)),
        Err(err) => err,
    };
    let response = err.raw_response();
    if let Some(region) = response.and_then(|r| r.headers().get("x-amz-bucket-region")) {
        return Ok(Some(region.to_owned()));
    }
    match response.map(|r| r.status().as_u16()) {
        Some(404) => Err(format!("Bucket '{}' not found", bucket)),
        Some(_) => Ok(None),
        // No response at all: credentials, network.
        None => Err(describe(&err)),
    }
}

/// The object's text and ETag. Only UTF-8 objects up to MAX_OBJECT_BYTES.
pub async fn get_markdown(
    client: &Client,
    uri: &S3Uri,
) -> Result<(String, Option<String>), String> {
    let fail = |e: String| format!("Failed to read '{}': {}", uri, e);
    let out = client
        .get_object()
        .bucket(&uri.bucket)
        .key(&uri.key)
        .send()
        .await
        .map_err(|e| fail(describe(&e)))?;
    let too_big = || {
        fail(format!(
            "larger than {} MiB",
            MAX_OBJECT_BYTES / 1024 / 1024
        ))
    };
    if out
        .content_length()
        .is_some_and(|n| n > MAX_OBJECT_BYTES as i64)
    {
        return Err(too_big());
    }
    let etag = out.e_tag().map(str::to_owned);
    let bytes = out
        .body
        .collect()
        .await
        .map_err(|e| fail(e.to_string()))?
        .to_vec();
    if bytes.len() > MAX_OBJECT_BYTES {
        return Err(too_big());
    }
    let text = String::from_utf8(bytes).map_err(|_| fail("not UTF-8 text".into()))?;
    Ok((text, etag))
}

/// The object's current ETag.
async fn head_etag(client: &Client, uri: &S3Uri) -> Result<Option<String>, String> {
    let out = client
        .head_object()
        .bucket(&uri.bucket)
        .key(&uri.key)
        .send()
        .await
        .map_err(|e| describe(&e))?;
    Ok(out.e_tag().map(str::to_owned))
}

/// List `folder` one level deep (`/` delimited). A folder of more than
/// MAX_LIST_PAGES pages comes back `truncated`.
pub async fn list_folder(client: &Client, folder: &S3Folder) -> Result<FolderListing, String> {
    let mut pages = client
        .list_objects_v2()
        .bucket(&folder.bucket)
        .prefix(&folder.prefix)
        .delimiter("/")
        .into_paginator()
        .send();
    let (mut prefixes, mut keys) = (Vec::new(), Vec::new());
    let mut truncated = false;
    for _ in 0..MAX_LIST_PAGES {
        let Some(page) = pages.next().await else {
            break;
        };
        let page =
            page.map_err(|e| format!("Failed to list '{}': {}", folder.location(), describe(&e)))?;
        truncated = page.is_truncated() == Some(true);
        prefixes.extend(
            page.common_prefixes()
                .iter()
                .filter_map(|p| p.prefix())
                .map(str::to_owned),
        );
        keys.extend(
            page.contents()
                .iter()
                .filter_map(|o| o.key())
                .map(str::to_owned),
        );
    }
    Ok(folder_listing(folder, prefixes, keys, truncated))
}

/// Turn a listing's common prefixes and keys into entries named relative to
/// `folder`, markdown files only, each list sorted as the local Files panel
/// sorts.
fn folder_listing(
    folder: &S3Folder,
    prefixes: Vec<String>,
    keys: Vec<String>,
    truncated: bool,
) -> FolderListing {
    let entry = |key: String, name: &str| DirEntryInfo {
        name: name.to_owned(),
        path: folder.location_of(&key),
    };
    let folders: Vec<DirEntryInfo> = prefixes
        .into_iter()
        .filter_map(|p| {
            let name = p
                .strip_prefix(&folder.prefix)?
                .strip_suffix('/')?
                .to_owned();
            // `a//` under `a/` has no name to show.
            (!name.is_empty()).then(|| entry(p, &name))
        })
        .collect();
    let files: Vec<DirEntryInfo> = keys
        .into_iter()
        .filter(|k| crate::validated_path::has_markdown_extension(Path::new(k)))
        .filter_map(|k| {
            let name = k.strip_prefix(&folder.prefix)?.to_owned();
            Some(entry(k, &name))
        })
        .collect();
    FolderListing {
        location: folder.location(),
        name: folder.name().to_owned(),
        ancestors: std::iter::successors(folder.parent(), S3Folder::parent)
            .map(|above| above.location())
            .collect(),
        folders,
        files,
        truncated,
    }
    .sorted()
}

/// The buckets the credentials may list, or None when they may not
/// (AccessDenied): the browser then asks for a bucket name instead.
pub async fn list_buckets(client: &Client) -> Result<Option<Vec<String>>, String> {
    let mut pages = client.list_buckets().into_paginator().send();
    let mut names = Vec::new();
    for _ in 0..MAX_LIST_PAGES {
        let Some(page) = pages.next().await else {
            break;
        };
        match page {
            Ok(page) => names.extend(
                page.buckets()
                    .iter()
                    .filter_map(|b| b.name())
                    .map(str::to_owned),
            ),
            Err(e) if e.code() == Some("AccessDenied") => return Ok(None),
            Err(e) => return Err(format!("Failed to list buckets: {}", describe(&e))),
        }
    }
    names.sort_by_cached_key(|n| n.to_lowercase());
    Ok(Some(names))
}

/// Profile names in the AWS shared config (`[default]`, `[profile name]`)
/// and credentials (`[name]`) files, deduplicated and sorted.
fn profile_names(config: &str, credentials: &str) -> Vec<String> {
    fn sections(text: &str) -> impl Iterator<Item = &str> {
        text.lines().filter_map(|line| {
            let header = line.trim().strip_prefix('[')?.split(']').next()?;
            Some(header.trim())
        })
    }
    let from_config = sections(config).filter_map(|s| {
        if s == "default" {
            return Some(s);
        }
        let name = s.strip_prefix("profile")?;
        // `[profilex]` is not a profile; `[profile  x]` is.
        name.starts_with(char::is_whitespace).then(|| name.trim())
    });
    let mut names: Vec<String> = from_config
        .chain(sections(credentials))
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
        .collect();
    names.sort();
    names.dedup();
    names
}

/// The AWS profiles configured on this machine. The files are where the
/// SDK looks: `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE`, else
/// `~/.aws/config` and `~/.aws/credentials`.
pub fn list_profiles(home: &Path) -> Vec<String> {
    let read = |var: &str, default: &str| {
        let path = match std::env::var(var) {
            Ok(path) => match path.strip_prefix("~/") {
                Some(rest) => home.join(rest),
                None => PathBuf::from(path),
            },
            Err(_) => home.join(".aws").join(default),
        };
        std::fs::read_to_string(path).unwrap_or_default()
    };
    profile_names(
        &read("AWS_CONFIG_FILE", "config"),
        &read("AWS_SHARED_CREDENTIALS_FILE", "credentials"),
    )
}

/// Polls an open S3 document's ETag and tells its window when the object
/// changed, as the file watcher does for a local file. Dropping it stops
/// the poll.
pub struct S3Poll {
    task: tauri::async_runtime::JoinHandle<()>,
}

impl Drop for S3Poll {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Whether `current` differs from the ETag last seen, updating `known`.
fn etag_changed(known: &mut Option<String>, current: Option<String>) -> bool {
    if current.is_none() || *known == current {
        return false;
    }
    *known = current;
    true
}

/// Start polling `uri`, which was read at `etag`, for `label`. A failed
/// check (offline, expired credentials, a deleted object) is skipped, as the
/// file watcher ignores a deleted file.
pub fn start_poll<R: tauri::Runtime>(
    client: Client,
    uri: S3Uri,
    etag: Option<String>,
    label: String,
    app: tauri::AppHandle<R>,
) -> S3Poll {
    let task = tauri::async_runtime::spawn(async move {
        let mut known = etag;
        loop {
            tokio::time::sleep(POLL_INTERVAL).await;
            if let Ok(current) = head_etag(&client, &uri).await {
                if etag_changed(&mut known, current) {
                    let _ = app.emit_to(&label, crate::window_manager::FILE_CHANGED_EVENT, ());
                }
            }
        }
    });
    S3Poll { task }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_sdk_s3::config::http::HttpResponse;
    use aws_sdk_s3::operation::get_object::GetObjectOutput;
    use aws_sdk_s3::operation::head_bucket::HeadBucketOutput;
    use aws_sdk_s3::operation::list_buckets::ListBucketsOutput;
    use aws_sdk_s3::operation::list_objects_v2::ListObjectsV2Output;
    use aws_sdk_s3::primitives::{ByteStream, SdkBody};
    use aws_sdk_s3::types::{Bucket, CommonPrefix, Object};
    use aws_smithy_mocks::{mock, mock_client, RuleMode};

    fn uri() -> S3Uri {
        S3Uri::from_doc("s3://bucket/notes/a.md").unwrap().unwrap()
    }

    fn folder(prefix: &str) -> S3Folder {
        S3Folder {
            bucket: "bucket".into(),
            prefix: prefix.into(),
        }
    }

    fn names(entries: &[DirEntryInfo]) -> Vec<&str> {
        entries.iter().map(|e| e.name.as_str()).collect()
    }

    fn http(status: u16, headers: &[(&'static str, &'static str)]) -> HttpResponse {
        let mut response = HttpResponse::new(status.try_into().unwrap(), SdkBody::empty());
        for (name, value) in headers {
            response.headers_mut().insert(*name, *value);
        }
        response
    }

    #[tokio::test]
    async fn get_markdown_returns_text_and_etag() {
        let rule = mock!(Client::get_object)
            .match_requests(|r| r.bucket() == Some("bucket") && r.key() == Some("notes/a.md"))
            .then_output(|| {
                GetObjectOutput::builder()
                    .e_tag("\"abc\"")
                    .body(ByteStream::from_static(b"# Hi"))
                    .build()
            });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let (text, etag) = get_markdown(&client, &uri()).await.unwrap();
        assert_eq!(text, "# Hi");
        assert_eq!(etag.as_deref(), Some("\"abc\""));
    }

    #[tokio::test]
    async fn get_markdown_refuses_large_objects_before_reading_them() {
        let rule = mock!(Client::get_object).then_output(|| {
            GetObjectOutput::builder()
                .content_length(MAX_OBJECT_BYTES as i64 + 1)
                .body(ByteStream::from_static(b""))
                .build()
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let err = get_markdown(&client, &uri()).await.unwrap_err();
        assert!(err.contains("larger than 20 MiB"), "{err}");
    }

    #[tokio::test]
    async fn get_markdown_refuses_binary_objects() {
        let rule = mock!(Client::get_object).then_output(|| {
            GetObjectOutput::builder()
                .body(ByteStream::from_static(&[0xff, 0xfe, 0x00]))
                .build()
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let err = get_markdown(&client, &uri()).await.unwrap_err();
        assert!(err.contains("not UTF-8"), "{err}");
    }

    #[tokio::test]
    async fn get_markdown_reports_the_service_error() {
        let rule = mock!(Client::get_object).then_http_response(|| {
            let mut response = http(404, &[]);
            *response.body_mut() = SdkBody::from(
                "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>",
            );
            response
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let err = get_markdown(&client, &uri()).await.unwrap_err();
        assert_eq!(
            err,
            "Failed to read 's3://bucket/notes/a.md': NoSuchKey: The specified key does not exist."
        );
    }

    #[tokio::test]
    async fn bucket_region_comes_from_head_bucket() {
        let rule = mock!(Client::head_bucket).then_output(|| {
            HeadBucketOutput::builder()
                .bucket_region("eu-west-1")
                .build()
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        assert_eq!(
            bucket_region(&client, "bucket").await.unwrap().as_deref(),
            Some("eu-west-1")
        );
    }

    #[tokio::test]
    async fn bucket_region_follows_the_redirect_header() {
        let rule = mock!(Client::head_bucket)
            .then_http_response(|| http(301, &[("x-amz-bucket-region", "ap-southeast-2")]));
        let client = mock_client!(aws_sdk_s3, [&rule]);
        assert_eq!(
            bucket_region(&client, "bucket").await.unwrap().as_deref(),
            Some("ap-southeast-2")
        );
    }

    #[tokio::test]
    async fn bucket_region_unknown_when_forbidden_without_a_header() {
        let rule = mock!(Client::head_bucket).then_http_response(|| http(403, &[]));
        let client = mock_client!(aws_sdk_s3, [&rule]);
        assert_eq!(bucket_region(&client, "bucket").await.unwrap(), None);
    }

    #[tokio::test]
    async fn bucket_region_reports_a_missing_bucket() {
        let rule = mock!(Client::head_bucket).then_http_response(|| http(404, &[]));
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let err = bucket_region(&client, "bucket").await.unwrap_err();
        assert_eq!(err, "Bucket 'bucket' not found");
    }

    #[tokio::test]
    async fn list_folder_reads_every_page() {
        let rule = mock!(Client::list_objects_v2)
            .sequence()
            .output(|| {
                ListObjectsV2Output::builder()
                    .common_prefixes(CommonPrefix::builder().prefix("notes/zeta/").build())
                    .contents(Object::builder().key("notes/b.md").build())
                    .is_truncated(true)
                    .next_continuation_token("next")
                    .build()
            })
            .output(|| {
                ListObjectsV2Output::builder()
                    .contents(Object::builder().key("notes/A.markdown").build())
                    .contents(Object::builder().key("notes/image.png").build())
                    .build()
            })
            .build();
        let client = mock_client!(aws_sdk_s3, RuleMode::MatchAny, [&rule]);
        let listing = list_folder(&client, &folder("notes/")).await.unwrap();
        assert_eq!(names(&listing.folders), vec!["zeta"]);
        assert_eq!(listing.folders[0].path, "s3://bucket/notes/zeta/");
        assert_eq!(names(&listing.files), vec!["A.markdown", "b.md"]);
        assert_eq!(listing.files[1].path, "s3://bucket/notes/b.md");
        assert!(!listing.truncated);
        assert_eq!(rule.num_calls(), 2);
    }

    #[tokio::test]
    async fn list_folder_stops_at_the_page_cap() {
        // Each page names the next; the paginator stops on a repeated token.
        let pages = std::sync::atomic::AtomicU32::new(0);
        let rule = mock!(Client::list_objects_v2)
            .sequence()
            .output(move || {
                let page = pages.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                ListObjectsV2Output::builder()
                    .contents(Object::builder().key(format!("notes/{page}.md")).build())
                    .is_truncated(true)
                    .next_continuation_token((page + 1).to_string())
                    .build()
            })
            .repeatedly()
            .build();
        let client = mock_client!(aws_sdk_s3, [&rule]);
        let listing = list_folder(&client, &folder("notes/")).await.unwrap();
        assert!(listing.truncated);
        assert_eq!(listing.files.len(), MAX_LIST_PAGES);
        assert_eq!(rule.num_calls(), MAX_LIST_PAGES);
    }

    #[test]
    fn folder_listing_skips_unnamed_prefixes_and_non_markdown() {
        let listing = folder_listing(
            &folder("a/"),
            vec!["a//".into(), "a/Docs/".into(), "a/b/".into()],
            vec!["a/".into(), "a/x.txt".into(), "a/y.md".into()],
            true,
        );
        assert_eq!(names(&listing.folders), vec!["b", "Docs"]);
        assert_eq!(names(&listing.files), vec!["y.md"]);
        assert!(listing.truncated);
    }

    // The Files panel goes up through `ancestors`, nearest first, and stops
    // at the bucket's root, which has none.
    #[test]
    fn folder_listing_names_the_folder_and_those_above() {
        let nested = folder_listing(&folder("a/b/"), vec![], vec![], false);
        assert_eq!(nested.location, "s3://bucket/a/b/");
        assert_eq!(nested.name, "b");
        assert_eq!(nested.ancestors, ["s3://bucket/a/", "s3://bucket/"]);

        let root = folder_listing(&folder(""), vec![], vec![], false);
        assert_eq!(root.location, "s3://bucket/");
        assert_eq!(root.name, "bucket");
        assert!(root.ancestors.is_empty());
    }

    #[tokio::test]
    async fn list_buckets_sorts_names() {
        let rule = mock!(Client::list_buckets).then_output(|| {
            ListBucketsOutput::builder()
                .buckets(Bucket::builder().name("zeta").build())
                .buckets(Bucket::builder().name("Alpha").build())
                .build()
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        assert_eq!(
            list_buckets(&client).await.unwrap(),
            Some(vec!["Alpha".to_owned(), "zeta".to_owned()])
        );
    }

    #[tokio::test]
    async fn list_buckets_access_denied_is_none() {
        let rule = mock!(Client::list_buckets).then_http_response(|| {
            let mut response = http(403, &[]);
            *response.body_mut() = SdkBody::from(
                "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>",
            );
            response
        });
        let client = mock_client!(aws_sdk_s3, [&rule]);
        assert_eq!(list_buckets(&client).await.unwrap(), None);
    }

    #[test]
    fn profile_names_come_from_both_files() {
        let config = "[default]\nregion = us-east-1\n\n[profile work]\nsso_session = corp\n\
                      [sso-session corp]\n[services local]\n[profilex]\n  [ profile  spaced ]  \n";
        let credentials = "[default]\naws_access_key_id = x\n[ci]\n# [commented]\n";
        assert_eq!(
            profile_names(config, credentials),
            vec!["ci", "default", "spaced", "work"]
        );
    }

    #[test]
    fn profiles_and_their_clients_reset_on_change() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("s3.json");
        let clients = S3Clients::load(file.clone());
        assert_eq!(clients.profile(), None);

        clients.set_profile(Some("work".into())).unwrap();
        assert_eq!(
            S3Clients::load(file.clone()).profile().as_deref(),
            Some("work")
        );

        clients.set_profile(None).unwrap();
        assert_eq!(S3Clients::load(file).profile(), None);
    }

    #[test]
    fn etag_change_fires_once_per_change() {
        let mut known = Some("\"1\"".to_owned());
        assert!(!etag_changed(&mut known, Some("\"1\"".into())));
        assert!(etag_changed(&mut known, Some("\"2\"".into())));
        assert!(!etag_changed(&mut known, Some("\"2\"".into())));
        // A response without an ETag says nothing about a change.
        assert!(!etag_changed(&mut known, None));
        assert_eq!(known.as_deref(), Some("\"2\""));
    }
}
