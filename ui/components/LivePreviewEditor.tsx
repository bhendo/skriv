import { keymap } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import { indentWithTab } from "@codemirror/commands";
import {
  defaultHideExtensions,
  blockQuoteExtension,
  taskExtension,
  imageExtension,
  emojiExtension,
  horizonalRuleExtension,
  dashExtension,
  revealBlockOnArrowExtension,
  fixedTabWidthExtension,
  softIndentExtension,
  codeBlockDecorationsExtension,
  prosemarkBaseThemeSetup,
} from "@prosemark/core";
import {
  depthAwareBulletExtension,
  mermaidPreviewExtension,
  tablePreviewExtension,
  livePreviewFormattingKeymap,
  listIndentKeymap,
  modClickLinkExtension,
  pointerAnchorExtension,
  seedTableLayout,
} from "../live-preview";
import { useCodeMirrorEditor } from "../hooks/useCodeMirrorEditor";
import { sharedEditorExtensions, sharedEditorKeymap } from "../utils/editorSetup";
import { livePreviewMarkdown } from "../markdown/language";
import type { EditorProps } from "../types/editor";

export function livePreviewExtensions(): Extension {
  return [
    // ProseMark live-preview core: prosemarkBasicSetup() from
    // @prosemark/core 0.0.9, minus searchKeymap (Cmd+F belongs to
    // SearchBar), foldGutter, and lintKeymap. The
    // defaultFoldableSyntaxExtensions bundle is unpacked below so
    // bulletListExtension (fixed "•" at every depth) can be swapped
    // for the local depthAwareBulletExtension. Re-diff both the setup
    // and the bundle members on upgrades.
    defaultHideExtensions,
    blockQuoteExtension,
    depthAwareBulletExtension, // in place of bulletListExtension
    taskExtension,
    imageExtension,
    emojiExtension,
    horizonalRuleExtension, // upstream export name really is missing the "t"
    dashExtension,
    revealBlockOnArrowExtension,
    modClickLinkExtension,
    fixedTabWidthExtension,
    softIndentExtension,
    codeBlockDecorationsExtension,
    mermaidPreviewExtension,
    tablePreviewExtension,
    prosemarkBaseThemeSetup(),
    sharedEditorExtensions(),
    keymap.of([
      ...livePreviewFormattingKeymap,
      ...sharedEditorKeymap,
      // List-aware Tab/Shift-Tab (#85); falls through to indentWithTab
      // outside list items.
      ...listIndentKeymap,
      indentWithTab,
    ]),
    // Keeps clicked text under the pointer when the click folds or
    // unfolds a block above it (#100).
    pointerAnchorExtension(),
    livePreviewMarkdown,
  ];
}

export function LivePreviewEditor(props: EditorProps) {
  const containerRef = useCodeMirrorEditor({
    ...props,
    extensions: livePreviewExtensions,
    // Table height estimates are read while the view is constructed,
    // before it measures anything (#104).
    beforeMount: seedTableLayout,
  });
  return <div ref={containerRef} className="live-preview-editor" />;
}
