import { describe, it, expect } from "vitest";
import { EditorState, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { livePreviewExtensions } from "../../components/LivePreviewEditor";
import { sourceExtensions } from "../../components/SourceEditor";
import { claimedKeys } from "../../utils/editorKeymap";
import { canonicalKey } from "../../utils/keys";
import { KEY_PLATFORMS, type KeyPlatform } from "../../utils/platform";
import { registryKeys } from "../../utils/shortcuts";

/**
 * Overlaps kept on purpose. A key the editor runs never reaches the app's
 * shortcuts (useKeyboardShortcuts skips handled keys), so the editor's
 * binding wins while it has focus and the registry's everywhere else. Each
 * one needs a reason.
 */
const ALLOWED: ReadonlyArray<{ editor: string; key: string; reason: string }> = [];

const EDITORS: ReadonlyArray<[name: string, extensions: () => Extension]> = [
  ["live preview", livePreviewExtensions],
  ["source", sourceExtensions],
];

/**
 * Every chord an editor binds on one platform, read from the keymaps of a
 * state built the way the editor builds it, so keymaps inside extensions
 * (ProseMark's among them) count too.
 */
function editorKeys(extensions: () => Extension, platform: KeyPlatform): string[] {
  const state = EditorState.create({ extensions: extensions() });
  return state
    .facet(keymap)
    .flat()
    .flatMap((b) => claimedKeys(b, platform));
}

describe("editor keymaps and the shortcut registry", () => {
  it.each(KEY_PLATFORMS)("share no chord on %s beyond the allowed ones", (platform) => {
    const reserved = registryKeys(platform);
    const overlaps = new Set(
      EDITORS.flatMap(([name, extensions]) =>
        editorKeys(extensions, platform)
          .filter((key) => reserved.has(key))
          .map((key) => `${name}: ${key}`)
      )
    );
    const allowed = ALLOWED.map((a) => `${a.editor}: ${canonicalKey(a.key, platform)}`);

    expect([...overlaps].filter((o) => !allowed.includes(o))).toEqual([]);
    // An allowance that no longer overlaps is stale: delete it.
    expect(allowed.filter((a) => !overlaps.has(a))).toEqual([]);
  });
});
