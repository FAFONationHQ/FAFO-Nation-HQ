import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-asset-authority-binding.postgres.integration.test.mjs"],
    passWithNoTests: false,
    fileParallelism: false,
  },
});
