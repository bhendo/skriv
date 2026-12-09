import { useCallback, useEffect, useState } from "react";
import { usePrefToggle } from "./usePrefToggle";
import { filesOpenPref } from "../utils/prefs";
import { filesFit, filesSize } from "../utils/layoutRoom";

/** How Files shows (#164): beside the text, over it, or not at all. */
export type FilesMode = "docked" | "floating" | "closed";

/** Whether the window holds Files beside the full text column. */
function filesRoom(): boolean {
  return filesFit(window.innerWidth, filesSize());
}

/**
 * The Files panel's state (#164). Where the window holds Files beside the
 * full text column, it docks there while its stored preference (#156) is on,
 * and the toggle flips that preference. Where it doesn't, the toggle floats
 * Files over the text instead, for the moment: a file opened, Escape or a
 * press elsewhere closes it, and nothing is stored. A resize that makes room
 * drops a floating Files.
 */
export function useFilesPanel(): {
  mode: FilesMode;
  toggle: () => void;
  closeFloating: () => void;
} {
  const [room, setRoom] = useState(filesRoom);
  const [docked, toggleDocked] = usePrefToggle(filesOpenPref);
  // Only ever true while there's no room
  const [floating, setFloating] = useState(false);

  useEffect(() => {
    const onResize = () => {
      const next = filesRoom();
      setRoom(next);
      if (next) setFloating(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const toggle = useCallback(() => {
    if (room) toggleDocked();
    else setFloating((open) => !open);
  }, [room, toggleDocked]);
  const closeFloating = useCallback(() => setFloating(false), []);

  const mode = room ? (docked ? "docked" : "closed") : floating ? "floating" : "closed";
  return { mode, toggle, closeFloating };
}
