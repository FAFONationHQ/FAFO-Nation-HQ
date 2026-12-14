import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/commissioning/initial-administrator.postgres.integration.test.mjs",
    ],
    fileParallelism: false,
    passWithNoTests: false,
  },
});