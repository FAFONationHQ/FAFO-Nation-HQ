import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/nrdc-product-truth.postgres.integration.test.mjs"],
    passWithNoTests: false,
    fileParallelism: false,
  },
});
