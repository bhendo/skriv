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
      // dynamically (#118). Type-only imports are fine.
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "mermaid",
              message: "Load mermaid lazily with loadMermaid() from ui/mermaid/renderer.ts (#118).",
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  }
);
