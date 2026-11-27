import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});