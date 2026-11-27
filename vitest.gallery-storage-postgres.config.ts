import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-storage.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
