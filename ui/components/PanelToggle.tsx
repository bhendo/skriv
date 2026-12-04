import { displayChord, shortcutById } from "../utils/shortcuts";

interface PanelToggleProps {
  /**
   * The shortcut that toggles the panel: its label names the button, its
   * chord the tooltip. Files sits at the window's top left, the outline at
   * the editor's top right.
   */
  shortcut: "toggle-files" | "toggle-outline";
  open: boolean;
  onToggle: () => void;
}

export function PanelToggle({ shortcut, open, onToggle }: PanelToggleProps) {
  const { label } = shortcutById(shortcut);
  const side = shortcut === "toggle-files" ? "left" : "right";
  // The icon's divider marks the panel's side of the window
  const divider = side === "left" ? 6 : 10;
  return (
    <button
      className={`panel-toggle ${side}`}
      aria-label={label}
      aria-pressed={open}
      title={`${label} (${displayChord(shortcut)})`}
      onClick={onToggle}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
        <line x1={divider} y1="2.75" x2={divider} y2="13.25" />
      </svg>
    </button>
  );
}
