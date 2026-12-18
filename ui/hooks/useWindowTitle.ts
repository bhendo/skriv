import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { homeDir } from "@tauri-apps/api/path";
import { windowTitle } from "../utils/path";

/** Keep the native title in step with the document: `name — ~/dir — Edited`. */
export function useWindowTitle(path: string | null, isModified: boolean, readOnly: boolean): void {
  // null until resolved (or forever outside Tauri, e.g. e2e in a browser);
  // windowTitle then shows the unabbreviated directory.
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    homeDir().then(setHome, () => {});
  }, []);

  useEffect(() => {
    void getCurrentWindow().setTitle(windowTitle(path, home, isModified, readOnly));
  }, [path, home, isModified, readOnly]);
}
