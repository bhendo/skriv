import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useWindowEvent } from "./useWindowEvent";

interface UseDocumentLifecycleOptions {
  isModified: boolean;
  docVersion: number;
  openFile: (path: string) => Promise<void>;
  reloadFile: () => Promise<void>;
}

/**
 * What the backend tells this window about its document: the file it opens
 * at launch, files sent to it later (`file-opened`), and changes made outside
 * the app (`file-changed`). A change to a clean document reloads it; with
 * unsaved edits the reload banner asks first.
 */
export function useDocumentLifecycle({
  isModified,
  docVersion,
  openFile,
  reloadFile,
}: UseDocumentLifecycleOptions) {
  // The document version the banner was raised for: opening or reloading a
  // document bumps the version, which hides it without an effect.
  const [bannerVersion, setBannerVersion] = useState<number | null>(null);

  const reload = () => {
    setBannerVersion(null);
    void reloadFile();
  };

  useEffect(() => {
    void invoke<string | null>("get_opened_file").then((launchPath) => {
      if (launchPath) void openFile(launchPath);
    });
  }, [openFile]);

  useWindowEvent("file-opened", openFile);

  useWindowEvent("file-changed", () => {
    if (isModified) setBannerVersion(docVersion);
    else reload();
  });

  return {
    showReloadBanner: bannerVersion === docVersion,
    reload,
    dismissReloadBanner: () => setBannerVersion(null),
  };
}
