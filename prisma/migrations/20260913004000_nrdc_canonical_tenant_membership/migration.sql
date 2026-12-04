BEGIN;

DO $$
BEGIN
  IF to_regtype('public."TenantMembershipStatus"') IS NOT NULL
    OR to_regclass('public."TenantMembership"') IS NOT NULL THEN
    RAISE EXCEPTION 'MOD-0043 precondition failed: TenantMembership authority already exists';
  END IF;
  IF to_regclass('public."User"') IS NULL OR to_regclass('public."Tenant"') IS NULL THEN
    RAISE EXCEPTION 'MOD-0043 precondition failed: canonical Member or Tenant authority is absent';
  END IF;
END $$;

CREATE TYPE "TenantMembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

CREATE TABLE "TenantMembership" (
  "id" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "status" "TenantMembershipStatus" NOT NULL,
  "provisioningReference" TEXT NOT NULL,
  "suspensionEffectiveAt" TIMESTAMP(3),
  "suspensionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TenantMembership_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantMembership_id_nonempty" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id")),
  CONSTRAINT "TenantMembership_provisioning_reference" CHECK (length("provisioningReference") BETWEEN 1 AND 500 AND "provisioningReference" = btrim("provisioningReference")),
  CONSTRAINT "TenantMembership_lifecycle_evidence" CHECK (("status" = 'ACTIVE' AND "suspensionEffectiveAt" IS NULL AND "suspensionReason" IS NULL) OR ("status" = 'SUSPENDED' AND "suspensionEffectiveAt" IS NOT NULL AND length("suspensionReason") BETWEEN 1 AND 500 AND "suspensionReason" = btrim("suspensionReason")))
);

CREATE UNIQUE INDEX "TenantMembership_memberId_tenantId_key" ON "TenantMembership"("memberId", "tenantId");
CREATE INDEX "TenantMembership_memberId_status_idx" ON "TenantMembership"("memberId", "status");
CREATE INDEX "TenantMembership_tenantId_status_idx" ON "TenantMembership"("tenantId", "status");

ALTER TABLE "TenantMembership"
  ADD CONSTRAINT "TenantMembership_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "TenantMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
