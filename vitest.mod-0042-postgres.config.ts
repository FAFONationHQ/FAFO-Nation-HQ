import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/nrdc-mod-0042-authentication-identity.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
