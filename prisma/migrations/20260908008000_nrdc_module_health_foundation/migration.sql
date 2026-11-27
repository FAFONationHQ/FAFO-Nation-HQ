-- CP-T1B-1A: capability-aware durable Module Health foundation.
BEGIN;

ALTER TABLE "PlatformModuleHealth"
  ADD COLUMN "canonicalModuleId" TEXT,
  ADD COLUMN "capabilityId" TEXT NOT NULL DEFAULT 'module.runtime',
  ADD COLUMN "operationalState" TEXT NOT NULL DEFAULT 'ENABLED';

UPDATE "PlatformModuleHealth"
SET
  "canonicalModuleId" = CASE
    WHEN "moduleId" = 'payments' THEN 'NRDC-MOD-0030'
    WHEN "moduleId" = 'stripe-payments' THEN 'NRDC-MOD-0031'
    WHEN "moduleId" = 'paypal-payments' THEN 'NRDC-MOD-0032'
    WHEN "moduleId" ~ '^NRDC-MOD-[0-9]{4}$' THEN "moduleId"
    ELSE NULL
  END,
  "operationalState" = CASE
    WHEN "state" = 'DISABLED' THEN 'DISABLED'
    ELSE 'ENABLED'
  END,
  "reasonCode" = COALESCE(
    "reasonCode",
    CASE
      WHEN "state" = 'ACTIVE' THEN 'LEGACY_ACTIVE_UNQUALIFIED'
      WHEN "state" = 'DISABLED' THEN 'LEGACY_DISABLED_WITHOUT_HEALTH_EVIDENCE'
      ELSE NULL
    END
  ),
  "state" = CASE
    WHEN "state" = 'ACTIVE' THEN 'UNCERTAIN'
    WHEN "state" = 'CONTAINED' THEN 'QUARANTINED'
    WHEN "state" = 'RECOVERY_VALIDATION' THEN 'REQUALIFYING'
    WHEN "state" = 'DISABLED' THEN 'UNCERTAIN'
    ELSE "state"
  END;

ALTER TABLE "PlatformModuleHealth"
  DROP CONSTRAINT "PlatformModuleHealth_scopeKey_moduleId_key";

CREATE UNIQUE INDEX "PlatformModuleHealth_scopeKey_canonicalModuleId_capabilityId_key"
  ON "PlatformModuleHealth"("scopeKey", "canonicalModuleId", "capabilityId");
CREATE INDEX "PlatformModuleHealth_scopeKey_moduleId_capabilityId_idx"
  ON "PlatformModuleHealth"("scopeKey", "moduleId", "capabilityId");
CREATE INDEX "PlatformModuleHealth_tenantId_canonicalModuleId_capabilityId_state_idx"
  ON "PlatformModuleHealth"("tenantId", "canonicalModuleId", "capabilityId", "state");

COMMIT;
