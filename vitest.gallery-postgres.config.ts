import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});