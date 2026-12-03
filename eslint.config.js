import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["ui/dist/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["ui/**"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Mermaid is most of the bundle; only loadMermaid() may import it,
      // dynamically (#118). panzoom only serves diagrams, so it loads with
      // them (#143). Type-only imports are fine.
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mermaid",
              message: "Load mermaid lazily with loadMermaid() from ui/mermaid/renderer.ts (#118).",
              allowTypeImports: true,
            },
            {
              name: "panzoom",
              message: "Load panzoom lazily with loadPanZoom() from ui/mermaid/panzoom.ts (#143).",
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  }
);
