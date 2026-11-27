import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/nrdc-mod-0036-member.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
