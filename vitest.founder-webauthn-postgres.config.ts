import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/unit/founder-webauthn-service.postgres.integration.test.mjs"],
    testTimeout: 30000,
  },
});
