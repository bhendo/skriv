// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("../../theme/skriv.css", import.meta.url)), "utf8");

/** Every `property: value` declaration, comments stripped. */
function declarations(source: string): Array<{ property: string; value: string }> {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...stripped.matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)].map(([, property, value]) => ({
    property,
    value: value.trim(),
  }));
}

const LITERAL_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|\b(?:white|black)\b/i;
// Black scrims and shadows read the same on either background.
const BLACK_SCRIM = /rgba\(0, 0, 0, [\d.]+\)/g;

/** Whether a declaration hard-codes a color that can't follow the scheme. */
function hardCodesColor({ property, value }: { property: string; value: string }): boolean {
  // The oneDark code-block palette is the same in both schemes.
  if (property.startsWith("--pm-syntax-")) return false;
  return LITERAL_COLOR.test(value.replace(BLACK_SCRIM, ""));
}

describe("skriv.css palette", () => {
  // A literal color can't follow the dark scheme: .mermaid-error's hard-coded
  // red and the case toggle's white text broke dark mode (#117).
  it("takes every color from the colors.css variables", () => {
    const literals = declarations(css)
      .filter(hardCodesColor)
      .map((d) => `${d.property}: ${d.value}`);
    expect(literals).toEqual([]);
  });
});
