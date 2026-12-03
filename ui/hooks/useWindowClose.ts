import { useEffect, useEffectEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { promptUnsavedChanges } from "../utils/unsavedChanges";
import { useWindowEvent } from "./useWindowEvent";

interface UseWindowCloseOptions {
  isModified: boolean;
  /** Resolves true when the save actually happened (false on cancel/failure). */
  onSave: () => Promise<boolean>;
  /**
   * Consulted at close time: when true, save-and-close silently instead of
   * prompting (auto-save would have written these changes moments later
   * anyway). A failed save still falls back to the prompt.
   */
  shouldAutoSave: () => boolean;
}

export function useWindowClose({ isModified, onSave, shouldAutoSave }: UseWindowCloseOptions) {
  const handleCloseRequest = async () => {
    if (!isModified) {
      await invoke("close_window");
      return;
    }

    if (shouldAutoSave() && (await onSave())) {
      await invoke("close_window");
      return;
    }

    const choice = await promptUnsavedChanges();
    if (choice === "save") {
      // Only close when the save went through — a cancelled Save As or a
      // write failure must keep the window (and its content) alive.
      if (await onSave()) {
        await invoke("close_window");
      }
    } else if (choice === "dont-save") {
      await invoke("close_window");
    }
    // "cancel" or dialog dismissed → do nothing, keep window open
  };

  const onCloseRequested = useEffectEvent(handleCloseRequest);
  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      // Always prevent native close — we manage it via close_window command
      event.preventDefault();
      await onCloseRequested();
    });
    return () => void unlisten.then((fn) => fn());
  }, []);

  // On quit, the backend sends this to every window.
  useWindowEvent("quit-requested", handleCloseRequest);
}
