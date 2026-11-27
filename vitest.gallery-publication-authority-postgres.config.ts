import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-publication-authority.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
