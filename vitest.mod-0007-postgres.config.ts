import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/nrdc-mod-0007-health-authorization.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
