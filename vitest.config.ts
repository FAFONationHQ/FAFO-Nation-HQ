import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.{ts,mts,js,mjs}"],
    exclude: [
      "tests/unit/commerce-v1d-postgres.integration.test.mjs",
      "tests/unit/nrdc-product-truth.postgres.integration.test.mjs",
      "tests/unit/gallery-asset-authority-binding.postgres.integration.test.mjs",
    ],
    fileParallelism: false, passWithNoTests: false,
  },
});
