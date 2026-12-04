import { useCallback, useEffect, useState } from "react";
import type { BoolPref } from "../utils/prefs";

/**
 * Window state that starts from a stored preference and stores each change,
 * so the next window starts the way this one was left (#156).
 */
export function usePrefToggle(pref: BoolPref): [boolean, () => void] {
  const [on, setOn] = useState(pref.load);
  const toggle = useCallback(() => setOn((value) => !value), []);
  useEffect(() => {
    pref.store(on);
  }, [pref, on]);
  return [on, toggle];
}
