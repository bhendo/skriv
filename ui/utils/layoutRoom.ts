/**
 * Whether the Files panel and the outline fit beside the text column (#164).
 * Neither ever narrows or moves the column: Files docks only where the window
 * holds it beside the full column, and the outline's list sits in the right
 * margin only where it fits there. skriv.css holds the sizes; these read them.
 */

/** A px length off an element's computed style, custom properties included; NaN if unset. */
export function cssPx(el: Element, property: string): number {
  return parseFloat(getComputedStyle(el).getPropertyValue(property));
}

export interface OutlineSize {
  /** The narrowest the list may be; narrower, the ticks show instead. */
  min: number;
  /** The widest it grows. */
  max: number;
  /** From the editor area's right edge. */
  inset: number;
  /** The least room between the text and the list. */
  gap: number;
}

/**
 * The outline list's width in a margin `room` px wide, measured from the
 * text's right edge to the editor area's, or null when it doesn't fit there
 * and the ticks show instead.
 */
export function outlineListWidth(room: number, size: OutlineSize): number | null {
  const width = Math.floor(Math.min(size.max, room - size.inset - size.gap));
  return width >= size.min ? width : null;
}

/** The outline's sizes, as skriv.css sets them on `el`. */
export function outlineSize(el: Element): OutlineSize {
  return {
    min: cssPx(el, "--skriv-outline-min-width"),
    max: cssPx(el, "--skriv-outline-width"),
    inset: cssPx(el, "--skriv-outline-inset"),
    gap: cssPx(el, "--skriv-outline-gap"),
  };
}

export interface FilesSize {
  /** The Files panel's width. */
  files: number;
  /** The text column's widest, at this window width. */
  column: number;
  /** The column's side padding. */
  paddingX: number;
}

/** Whether a window `width` px wide holds Files beside the full text column. */
export function filesFit(width: number, size: FilesSize): boolean {
  return width - size.files >= size.column + 2 * size.paddingX;
}

/** The sizes Files docks by, as skriv.css sets them at the current window width. */
export function filesSize(): FilesSize {
  const root = document.documentElement;
  return {
    files: cssPx(root, "--skriv-files-width"),
    column: cssPx(root, "--skriv-editor-max-width"),
    paddingX: cssPx(root, "--skriv-editor-padding-x"),
  };
}
