import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs"],
    passWithNoTests: false,
  },
});