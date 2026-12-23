import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "packages/admin/src/api-client/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
