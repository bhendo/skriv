import { useEffect, useEffectEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Listen for a backend event sent to this window; returns the effect cleanup.
 * Window-scoped on purpose: the backend emits per window label, and a global
 * listen() from @tauri-apps/api/event receives every window's events.
 */
export function listenWindow<T>(name: string, handler: (payload: T) => void): () => void {
  const unlisten = getCurrentWindow().listen<T>(name, (event) => handler(event.payload));
  return () => void unlisten.then((fn) => fn());
}

/**
 * Subscribe to a window event for the component's lifetime. The handler may
 * change on every render; the subscription is made once and always calls
 * the latest one.
 */
export function useWindowEvent<T>(name: string, handler: (payload: T) => void): void {
  const onEvent = useEffectEvent(handler);
  useEffect(() => listenWindow<T>(name, (payload) => onEvent(payload)), [name]);
}
