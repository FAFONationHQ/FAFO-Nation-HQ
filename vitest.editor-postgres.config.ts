import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/editor-persistence.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
