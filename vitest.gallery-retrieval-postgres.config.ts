import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-retrieval.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
