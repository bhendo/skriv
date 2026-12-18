import { useEffect, useRef, type ReactNode } from "react";

interface DialogProps {
  title: string;
  /** Accessible name of the close button. */
  closeLabel?: string;
  /** Added to the panel's `cheatsheet` class. */
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A modal over the window: a titled panel on a backdrop. Escape, the close
 * button, or a click on the backdrop closes it.
 */
export function Dialog({ title, closeLabel = "Close", className, onClose, children }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus the dialog so Escape works immediately, unless something in it
  // took focus itself (autoFocus); the keydown handler sits on the backdrop,
  // which every focusable inside the panel bubbles up to.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
  }, []);

  return (
    <div
      className="cheatsheet-backdrop"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className={className ? `cheatsheet ${className}` : "cheatsheet"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="cheatsheet-header">
          <h2>{title}</h2>
          <button
            className="icon-btn"
            aria-label={closeLabel}
            title="Close (Esc)"
            onClick={onClose}
          >
            &#10005;
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
