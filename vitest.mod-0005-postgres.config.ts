import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/nrdc-mod-0005-health-episodes.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
