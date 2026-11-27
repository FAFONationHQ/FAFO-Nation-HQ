import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-transformation-derivative-registration.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});
