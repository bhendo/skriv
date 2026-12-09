import { useEffect, useEffectEvent, type RefObject } from "react";

/**
 * Close a surface floating over the text (#164) on Escape or on a press
 * outside it, while `active`. A press on an element matching `keep` doesn't
 * count as outside: the button that toggles the surface closes it itself.
 * One Escape closes one thing: an Escape something else already handled
 * (defaultPrevented) is left to it, and one that closes a surface is marked
 * handled in turn.
 */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
  keep?: string
): void {
  const dismiss = useEffectEvent(onDismiss);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      dismiss();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || ref.current?.contains(target)) return;
      if (keep && target.closest(keep)) return;
      dismiss();
    };
    document.addEventListener("keydown", onKeyDown);
    // Capture, so a handler below that stops the press can't hide it
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [active, ref, keep]);
}
