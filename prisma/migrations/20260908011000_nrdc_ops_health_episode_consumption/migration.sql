-- CP-T1B-3I-B: durable MOD-0005 health episodes and consumption receipts.
BEGIN;

CREATE TABLE "PlatformHealthEpisode" (
  "id" TEXT NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "canonicalModuleId" TEXT NOT NULL,
  "capabilityId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "openedByEventId" TEXT NOT NULL,
  "latestEventId" TEXT NOT NULL,
  "latestCasVersion" INTEGER NOT NULL,
  "latestEventOccurredAt" TIMESTAMP(3) NOT NULL,
  "restoredByEventId" TEXT,
  "caseSourceEventId" TEXT,
  "caseSourceModule" TEXT,
  "openedAt" TIMESTAMP(3) NOT NULL,
  "restoredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PlatformHealthEpisode_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformHealthEpisode_state_check" CHECK ("state" IN ('OPEN', 'RESTORED')),
  CONSTRAINT "PlatformHealthEpisode_case_link_check" CHECK (
    ("caseSourceEventId" IS NULL AND "caseSourceModule" IS NULL)
    OR ("caseSourceEventId" IS NOT NULL AND "caseSourceModule" IS NOT NULL)
  ),
  CONSTRAINT "PlatformHealthEpisode_restoration_check" CHECK (
    ("state" = 'OPEN' AND "restoredByEventId" IS NULL AND "restoredAt" IS NULL)
    OR ("state" = 'RESTORED' AND "restoredByEventId" IS NOT NULL AND "restoredAt" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "PlatformHealthEpisode_caseSourceEventId_key"
  ON "PlatformHealthEpisode"("caseSourceEventId");
CREATE UNIQUE INDEX "PlatformHealthEpisode_one_open_per_capability_key"
  ON "PlatformHealthEpisode"("scopeKey", "canonicalModuleId", "capabilityId")
  WHERE "state" = 'OPEN';
CREATE INDEX "PlatformHealthEpisode_scopeKey_module_capability_position_idx"
  ON "PlatformHealthEpisode"("scopeKey", "canonicalModuleId", "capabilityId", "latestCasVersion");
CREATE INDEX "PlatformHealthEpisode_tenant_module_capability_state_idx"
  ON "PlatformHealthEpisode"("tenantId", "canonicalModuleId", "capabilityId", "state");

CREATE TABLE "PlatformHealthEventReceipt" (
  "id" TEXT NOT NULL,
  "sourceEventId" TEXT NOT NULL,
  "sourceModule" TEXT NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "canonicalModuleId" TEXT NOT NULL,
  "capabilityId" TEXT NOT NULL,
  "resultingCasVersion" INTEGER NOT NULL,
  "eventOccurredAt" TIMESTAMP(3) NOT NULL,
  "effect" TEXT NOT NULL,
  "episodeId" TEXT,
  "consumedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PlatformHealthEventReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformHealthEventReceipt_effect_check" CHECK (
    "effect" IN ('OPENED', 'ADVANCED', 'RESTORED', 'NO_OPEN_EPISODE', 'IGNORED_STALE')
  ),
  CONSTRAINT "PlatformHealthEventReceipt_episode_fkey" FOREIGN KEY ("episodeId")
    REFERENCES "PlatformHealthEpisode"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PlatformHealthEventReceipt_sourceEventId_key"
  ON "PlatformHealthEventReceipt"("sourceEventId");
CREATE INDEX "PlatformHealthEventReceipt_scope_module_capability_position_idx"
  ON "PlatformHealthEventReceipt"("scopeKey", "canonicalModuleId", "capabilityId", "resultingCasVersion");
CREATE INDEX "PlatformHealthEventReceipt_tenant_source_occurred_idx"
  ON "PlatformHealthEventReceipt"("tenantId", "sourceModule", "eventOccurredAt");

COMMIT;
