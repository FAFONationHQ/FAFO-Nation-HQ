-- Pre-V1E additive hardening for the owner-approved disposable development/test database.
BEGIN;

ALTER TABLE "CommerceCart" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceCheckoutSession" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceOrder" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceOrderItem" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceOperation" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceIdempotency" ADD COLUMN "tenantId" TEXT;
ALTER TABLE "CommerceManualReview" ADD COLUMN "tenantId" TEXT;

UPDATE "CommerceCart" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceCheckoutSession" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceOrder" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceOrderItem" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceOperation" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceEvent" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceIdempotency" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;
UPDATE "CommerceManualReview" SET "tenantId" = 'fafo-nation' WHERE "tenantId" IS NULL;

ALTER TABLE "CommerceCart" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceCheckoutSession" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceOrder" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceOrderItem" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceOperation" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceIdempotency" ALTER COLUMN "tenantId" SET NOT NULL;
ALTER TABLE "CommerceManualReview" ALTER COLUMN "tenantId" SET NOT NULL;

ALTER TABLE "CommerceCheckoutSession"
  DROP CONSTRAINT IF EXISTS "CommerceCheckoutSession_idempotencyKey_key";
ALTER TABLE "CommerceOperation"
  DROP CONSTRAINT IF EXISTS "CommerceOperation_idempotencyKey_key";
ALTER TABLE "CommerceIdempotency"
  DROP CONSTRAINT IF EXISTS "CommerceIdempotency_pkey";
ALTER TABLE "CommerceIdempotency"
  ADD CONSTRAINT "CommerceIdempotency_pkey" PRIMARY KEY ("tenantId", "key");

ALTER TABLE "CommerceEvent" ADD COLUMN "eventVersion" INTEGER;
ALTER TABLE "CommerceEvent" ADD COLUMN "sourceModule" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "resourceType" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "resourceId" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "causationId" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "severity" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "classification" TEXT;
ALTER TABLE "CommerceEvent" ADD COLUMN "provenance" JSONB;

UPDATE "CommerceEvent" SET
  "eventVersion" = 1,
  "sourceModule" = 'commerce-orders',
  "resourceType" = 'ORDER',
  "resourceId" = COALESCE("orderId", "operationId", "id"),
  "correlationId" = COALESCE("correlationId", "id"),
  "severity" = 'GENERAL',
  "classification" = 'DOMAIN',
  "provenance" = '{"kind":"SYSTEM"}'::jsonb;

ALTER TABLE "CommerceEvent" ALTER COLUMN "eventVersion" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "sourceModule" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "resourceType" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "resourceId" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "correlationId" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "severity" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "classification" SET NOT NULL;
ALTER TABLE "CommerceEvent" ALTER COLUMN "provenance" SET NOT NULL;

DROP INDEX IF EXISTS "CommerceCart_ownerKind_ownerRef_idx";
DROP INDEX IF EXISTS "CommerceCheckoutSession_cartId_cartVersion_idx";
DROP INDEX IF EXISTS "CommerceOrder_checkoutId_idx";
DROP INDEX IF EXISTS "CommerceOrder_orderState_idx";
DROP INDEX IF EXISTS "CommerceOrderItem_orderId_idx";
DROP INDEX IF EXISTS "CommerceOperation_orderId_kind_idx";
DROP INDEX IF EXISTS "CommerceEvent_orderId_occurredAt_idx";
DROP INDEX IF EXISTS "CommerceManualReview_orderId_status_idx";

CREATE INDEX "CommerceCart_tenantId_ownerKind_ownerRef_idx"
  ON "CommerceCart"("tenantId", "ownerKind", "ownerRef");
CREATE UNIQUE INDEX "CommerceCheckoutSession_tenantId_idempotencyKey_key"
  ON "CommerceCheckoutSession"("tenantId", "idempotencyKey");
CREATE INDEX "CommerceCheckoutSession_tenantId_cartId_cartVersion_idx"
  ON "CommerceCheckoutSession"("tenantId", "cartId", "cartVersion");
CREATE INDEX "CommerceOrder_tenantId_checkoutId_idx"
  ON "CommerceOrder"("tenantId", "checkoutId");
CREATE INDEX "CommerceOrder_tenantId_orderState_idx"
  ON "CommerceOrder"("tenantId", "orderState");
CREATE INDEX "CommerceOrderItem_tenantId_orderId_idx"
  ON "CommerceOrderItem"("tenantId", "orderId");
CREATE UNIQUE INDEX "CommerceOperation_tenantId_idempotencyKey_key"
  ON "CommerceOperation"("tenantId", "idempotencyKey");
CREATE INDEX "CommerceOperation_tenantId_orderId_kind_idx"
  ON "CommerceOperation"("tenantId", "orderId", "kind");
CREATE INDEX "CommerceEvent_tenantId_orderId_occurredAt_idx"
  ON "CommerceEvent"("tenantId", "orderId", "occurredAt");
CREATE INDEX "CommerceEvent_tenantId_sourceModule_severity_occurredAt_idx"
  ON "CommerceEvent"("tenantId", "sourceModule", "severity", "occurredAt");
CREATE INDEX "CommerceManualReview_tenantId_orderId_status_idx"
  ON "CommerceManualReview"("tenantId", "orderId", "status");

CREATE TABLE "CommercePayment" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT PRIMARY KEY,
  "checkoutId" TEXT NOT NULL,
  "orderId" TEXT,
  "state" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommercePayment_tenantId_id_key" UNIQUE ("tenantId", "id"),
  CONSTRAINT "CommercePayment_tenantId_checkoutId_key" UNIQUE ("tenantId", "checkoutId")
);
CREATE INDEX "CommercePayment_tenantId_orderId_idx"
  ON "CommercePayment"("tenantId", "orderId");

CREATE TABLE "CommercePaymentAttempt" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT PRIMARY KEY,
  "paymentId" TEXT NOT NULL,
  "checkoutId" TEXT NOT NULL,
  "orderId" TEXT,
  "operationId" TEXT,
  "sequence" INTEGER NOT NULL,
  "provider" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "previousAttemptId" TEXT,
  "state" TEXT NOT NULL,
  "providerRef" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "reconciliation" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommercePaymentAttempt_tenantId_paymentId_fkey"
    FOREIGN KEY ("tenantId", "paymentId")
    REFERENCES "CommercePayment"("tenantId", "id") ON DELETE RESTRICT,
  CONSTRAINT "CommercePaymentAttempt_tenantId_paymentId_sequence_key"
    UNIQUE ("tenantId", "paymentId", "sequence"),
  CONSTRAINT "CommercePaymentAttempt_tenantId_idempotencyKey_key"
    UNIQUE ("tenantId", "idempotencyKey")
);
CREATE INDEX "CommercePaymentAttempt_tenantId_checkoutId_idx"
  ON "CommercePaymentAttempt"("tenantId", "checkoutId");
CREATE INDEX "CommercePaymentAttempt_tenantId_orderId_idx"
  ON "CommercePaymentAttempt"("tenantId", "orderId");

CREATE TABLE "PlatformModuleConfiguration" (
  "id" TEXT PRIMARY KEY,
  "scopeKey" TEXT NOT NULL,
  "tenantId" TEXT,
  "environment" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "version" INTEGER NOT NULL,
  "configuration" JSONB NOT NULL,
  "secretReferences" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformModuleConfiguration_scopeKey_environment_moduleId_key"
    UNIQUE ("scopeKey", "environment", "moduleId")
);
CREATE INDEX "PlatformModuleConfiguration_tenantId_environment_idx"
  ON "PlatformModuleConfiguration"("tenantId", "environment");
CREATE INDEX "PlatformModuleConfiguration_moduleId_environment_idx"
  ON "PlatformModuleConfiguration"("moduleId", "environment");

COMMIT;
