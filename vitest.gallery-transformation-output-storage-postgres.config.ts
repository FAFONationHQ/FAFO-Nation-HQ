import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-transformation-output-storage.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
