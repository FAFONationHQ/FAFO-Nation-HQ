-- Commerce V1E additive provider-event ledger for the disposable development/test database.
BEGIN;

ALTER TABLE "CommercePaymentAttempt"
  ADD COLUMN "providerOccurredAt" TIMESTAMP(3);

CREATE TABLE "CommerceProviderEvent" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT PRIMARY KEY,
  "provider" TEXT NOT NULL,
  "providerEventId" TEXT NOT NULL,
  "providerObjectId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  "orderId" TEXT,
  "disposition" TEXT NOT NULL,
  "targetAttemptState" TEXT,
  "targetPaymentState" TEXT,
  "providerOccurredAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "diagnostic" JSONB,
  CONSTRAINT "CommerceProviderEvent_provider_providerEventId_key"
    UNIQUE ("provider", "providerEventId")
);

CREATE INDEX "CommerceProviderEvent_tenantId_attemptId_providerOccurredAt_idx"
  ON "CommerceProviderEvent"("tenantId", "attemptId", "providerOccurredAt");
CREATE INDEX "CommerceProviderEvent_tenantId_paymentId_providerOccurredAt_idx"
  ON "CommerceProviderEvent"("tenantId", "paymentId", "providerOccurredAt");
CREATE INDEX "CommerceProviderEvent_tenantId_provider_providerObjectId_idx"
  ON "CommerceProviderEvent"("tenantId", "provider", "providerObjectId");

COMMIT;
