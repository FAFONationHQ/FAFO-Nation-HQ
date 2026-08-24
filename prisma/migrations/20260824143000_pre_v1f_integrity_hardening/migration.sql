-- Pre-V1F additive integrity hardening for canonical events, Ops, and module health.
BEGIN;

ALTER TABLE "CommerceEvent"
  ADD COLUMN "metadata" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "restrictedContextRef" TEXT;

CREATE TABLE "PlatformModuleHealth" (
  "id" TEXT PRIMARY KEY,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "moduleId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "reasonCode" TEXT,
  "initiatedBy" TEXT NOT NULL,
  "changedAt" TIMESTAMP(3) NOT NULL,
  "recoveryOutcome" TEXT,
  "recoveryValidatedAt" TIMESTAMP(3),
  "recoveryValidatorRef" TEXT,
  "version" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformModuleHealth_scopeKey_moduleId_key"
    UNIQUE ("scopeKey", "moduleId")
);

CREATE INDEX "PlatformModuleHealth_tenantId_moduleId_state_idx"
  ON "PlatformModuleHealth"("tenantId", "moduleId", "state");

CREATE TABLE "PlatformOpsEvent" (
  "id" TEXT PRIMARY KEY,
  "sourceEventId" TEXT NOT NULL UNIQUE,
  "sourceModule" TEXT NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "severity" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "caseState" TEXT,
  "restrictedContextRef" TEXT,
  "envelope" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "PlatformOpsEvent_tenantId_severity_createdAt_idx"
  ON "PlatformOpsEvent"("tenantId", "severity", "createdAt");
CREATE INDEX "PlatformOpsEvent_sourceModule_severity_createdAt_idx"
  ON "PlatformOpsEvent"("sourceModule", "severity", "createdAt");

COMMIT;
