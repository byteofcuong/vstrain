import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "dist-e2e", "node_modules", "playwright-report", "test-results"] },
  ...tseslint.configs.recommended,
  // Hai luật gốc của plugin (`specs/SPEC-viewer-url.md`): hook sau `return` sớm (lỗi trắng trang C1) và phụ thuộc
  // thiếu. Các luật của React Compiler không bật, vì dự án không dùng React Compiler.
  {
    plugins: { "react-hooks": reactHooks },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "error" },
  },
  {
    rules: {
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["warn", "error"] }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
);
