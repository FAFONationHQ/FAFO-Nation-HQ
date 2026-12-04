import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/unit/nrdc-mod-0043-tenant-membership.postgres.integration.test.mjs"], passWithNoTests: false, fileParallelism: false },
});