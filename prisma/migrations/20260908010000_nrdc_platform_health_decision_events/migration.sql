-- CP-T1B-2: generic durable Platform Event authority for Module Health decisions.
CREATE TABLE "PlatformEvent" (
  "id" TEXT NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "sourceModule" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventVersion" INTEGER NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "correlationId" TEXT NOT NULL,
  "causationId" TEXT,
  "envelope" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PlatformEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformEvent_scopeKey_sourceModule_occurredAt_idx"
  ON "PlatformEvent"("scopeKey", "sourceModule", "occurredAt");

CREATE INDEX "PlatformEvent_tenantId_eventType_occurredAt_idx"
  ON "PlatformEvent"("tenantId", "eventType", "occurredAt");