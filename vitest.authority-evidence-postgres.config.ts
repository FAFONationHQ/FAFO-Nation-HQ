import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/authority-evidence.postgres.integration.test.mjs"],
    passWithNoTests: false,
    fileParallelism: false,
  },
});
