import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-binary-validation.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
