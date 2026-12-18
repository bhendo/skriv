import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { DirEntryInfo } from "../components/Sidebar";
import { S3_SCHEME, withS3Scheme } from "../utils/path";
import { s3LocationPref } from "../utils/prefs";

/** One level of a bucket: its sub-folders and markdown files. */
export interface S3Listing {
  folders: DirEntryInfo[];
  files: DirEntryInfo[];
  /** The bucket had more than the backend reads; the lists are incomplete. */
  truncated: boolean;
}

interface AwsProfiles {
  profiles: string[];
  /** null: the AWS default chain picks (`AWS_PROFILE`, else `default`). */
  selected: string | null;
}

export type S3BrowserView =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "listed"; listing: S3Listing }
  /** At the root, when the profile may not list buckets: type one instead. */
  | { status: "no-bucket-list" };

/** The location of the bucket list. */
export const S3_ROOT = "";

/** What was typed, as a folder location: `bucket/dir` → `s3://bucket/dir/`. */
export function normalizeS3Location(input: string): string {
  const location = withS3Scheme(input);
  if (location === S3_SCHEME) return S3_ROOT;
  return location.endsWith("/") ? location : `${location}/`;
}

/** Whether what was typed names a markdown object (to open) rather than a folder. */
export function isMarkdownLocation(input: string): boolean {
  return /\.(md|markdown)$/.test(input.trim());
}

/** The folder above `location`; the bucket list above a bucket's root. */
export function parentS3Location(location: string): string {
  const rest = location.slice(S3_SCHEME.length).replace(/\/$/, "");
  const cut = rest.lastIndexOf("/");
  return cut < 0 ? S3_ROOT : S3_SCHEME + rest.slice(0, cut + 1);
}

async function fetchView(location: string): Promise<S3BrowserView> {
  if (location === S3_ROOT) {
    const buckets = await invoke<string[] | null>("list_s3_buckets");
    if (!buckets) return { status: "no-bucket-list" };
    const folders = buckets.map((name) => ({ name, path: `${S3_SCHEME}${name}/` }));
    return { status: "listed", listing: { folders, files: [], truncated: false } };
  }
  const listing = await invoke<S3Listing>("list_s3_folder", { location });
  return { status: "listed", listing };
}

/**
 * State for the Open from S3 browser (#180): the AWS profile, the location
 * being browsed (remembered across windows), and what it holds. A slow
 * listing that a later navigation overtook is dropped.
 */
export function useS3Browser() {
  const [profiles, setProfiles] = useState<AwsProfiles>({ profiles: [], selected: null });
  const [location, setLocation] = useState(() => s3LocationPref.load());
  const [view, setView] = useState<S3BrowserView>({ status: "loading" });
  const requestRef = useRef(0);

  const navigate = useCallback(async (target: string) => {
    const request = ++requestRef.current;
    setLocation(target);
    setView({ status: "loading" });
    let next: S3BrowserView;
    try {
      next = await fetchView(target);
      s3LocationPref.store(target);
    } catch (e) {
      next = { status: "error", message: String(e) };
    }
    if (request === requestRef.current) setView(next);
  }, []);

  // The location and profiles as the dialog opens; the location only once,
  // since navigating changes it.
  const initialLocation = useRef(location);
  useEffect(() => {
    void navigate(initialLocation.current);
    invoke<AwsProfiles>("list_aws_profiles")
      .then(setProfiles)
      .catch(() => {});
  }, [navigate]);

  const selectProfile = useCallback(
    async (profile: string | null) => {
      try {
        await invoke("set_aws_profile", { profile });
      } catch (e) {
        setView({ status: "error", message: String(e) });
        return;
      }
      setProfiles((prev) => ({ ...prev, selected: profile }));
      await navigate(location);
    },
    [location, navigate]
  );

  return { profiles, location, view, navigate, selectProfile };
}
