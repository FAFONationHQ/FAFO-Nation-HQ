CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "status" "TenantStatus" NOT NULL,
    "provisioningReference" TEXT NOT NULL,
    "suspensionEffectiveAt" TIMESTAMP(3),
    "suspensionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Tenant_id_nonempty" CHECK (length("id") > 0 AND "id" = btrim("id")),
    CONSTRAINT "Tenant_provisioning_reference_nonempty" CHECK (length(btrim("provisioningReference")) > 0),
    CONSTRAINT "Tenant_suspension_provenance" CHECK (
      ("status" = 'ACTIVE' AND "suspensionEffectiveAt" IS NULL AND "suspensionReason" IS NULL)
      OR
      ("status" = 'SUSPENDED' AND "suspensionEffectiveAt" IS NOT NULL AND length(btrim("suspensionReason")) > 0)
    )
);

CREATE INDEX "Tenant_status_updatedAt_idx" ON "Tenant"("status", "updatedAt");
