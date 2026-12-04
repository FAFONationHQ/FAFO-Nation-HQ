-- F09 qualification authority persistence foundation.
-- Structural scope only: transition enforcement and historical reconciliation are deferred.

BEGIN;

CREATE TYPE "QualificationAuthorityLifecycle" AS ENUM ('ACTIVE', 'SUPERSEDED', 'WITHDRAWN');

CREATE TABLE "QualificationApplicabilityScope" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "assetAuthorityBindingId" TEXT NOT NULL,
  "artworkMasterId" TEXT NOT NULL,
  "artworkMasterVersion" INTEGER NOT NULL,
  "exactAssetId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productVersion" INTEGER NOT NULL,
  "productDefinitionVersion" TEXT NOT NULL,
  "variantId" TEXT NOT NULL,
  "variantVersion" INTEGER NOT NULL,
  "variantDefinitionVersion" TEXT NOT NULL,
  "surfaceId" TEXT NOT NULL,
  "surfaceVersion" INTEGER NOT NULL,
  "surfaceDefinitionVersion" TEXT NOT NULL,
  "nationalEditionId" TEXT,
  "nationalEditionVersion" INTEGER,
  "nationalEditionDefinitionVersion" TEXT,
  "manufacturingAuthority" TEXT NOT NULL,
  "manufacturingCapabilityId" TEXT NOT NULL,
  "manufacturingCapabilityVersion" TEXT NOT NULL,
  "policyAuthority" TEXT NOT NULL,
  "policyId" TEXT NOT NULL,
  "policyVersion" TEXT NOT NULL,
  "qualificationVersion" TEXT NOT NULL,
  "currentAuthorityId" TEXT,
  "currentAuthorityVersion" INTEGER,
  "authorityVersion" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QualificationApplicabilityScope_pkey" PRIMARY KEY ("tenantId", "id"),
  CONSTRAINT "QualificationApplicabilityScope_authority_version_guard" CHECK ("authorityVersion" >= 0),
  CONSTRAINT "QualificationApplicabilityScope_current_authority_guard" CHECK (("currentAuthorityId" IS NULL) = ("currentAuthorityVersion" IS NULL)),
  CONSTRAINT "QualificationApplicabilityScope_edition_guard" CHECK (
    ("nationalEditionId" IS NULL AND "nationalEditionVersion" IS NULL AND "nationalEditionDefinitionVersion" IS NULL)
    OR ("nationalEditionId" IS NOT NULL AND "nationalEditionVersion" IS NOT NULL AND "nationalEditionDefinitionVersion" IS NOT NULL)
  )
);

CREATE TABLE "QualificationAuthority" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "applicabilityScopeId" TEXT NOT NULL,
  "qualificationId" TEXT NOT NULL,
  "qualificationPersistenceVersion" INTEGER NOT NULL,
  "lifecycle" "QualificationAuthorityLifecycle" NOT NULL,
  "predecessorAuthorityId" TEXT,
  "predecessorAuthorityVersion" INTEGER,
  "replacementAuthorityId" TEXT,
  "replacementAuthorityVersion" INTEGER,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QualificationAuthority_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "QualificationAuthority_version_guard" CHECK ("version" >= 0),
  CONSTRAINT "QualificationAuthority_predecessor_guard" CHECK (("predecessorAuthorityId" IS NULL) = ("predecessorAuthorityVersion" IS NULL)),
  CONSTRAINT "QualificationAuthority_replacement_guard" CHECK (("replacementAuthorityId" IS NULL) = ("replacementAuthorityVersion" IS NULL)),
  CONSTRAINT "QualificationAuthority_distinct_links_guard" CHECK (
    ("predecessorAuthorityId", "predecessorAuthorityVersion") IS DISTINCT FROM ("id", "version")
    AND ("replacementAuthorityId", "replacementAuthorityVersion") IS DISTINCT FROM ("id", "version")
  )
);

CREATE TABLE "QualificationAuthorityEvent" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "applicabilityScopeId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "previousAuthorityId" TEXT,
  "previousAuthorityVersion" INTEGER,
  "resultingAuthorityId" TEXT NOT NULL,
  "resultingAuthorityVersion" INTEGER NOT NULL,
  "previousLifecycle" "QualificationAuthorityLifecycle",
  "resultingLifecycle" "QualificationAuthorityLifecycle" NOT NULL,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QualificationAuthorityEvent_pkey" PRIMARY KEY ("tenantId", "id"),
  CONSTRAINT "QualificationAuthorityEvent_previous_guard" CHECK (
    ("previousAuthorityId" IS NULL) = ("previousAuthorityVersion" IS NULL)
    AND ("previousAuthorityId" IS NULL) = ("previousLifecycle" IS NULL)
  ),
  CONSTRAINT "QualificationAuthorityEvent_resulting_version_guard" CHECK ("resultingAuthorityVersion" >= 0)
);

CREATE UNIQUE INDEX "QualificationApplicabilityScope_authority_version_key"
ON "QualificationApplicabilityScope"("tenantId", "id", "authorityVersion");
CREATE UNIQUE INDEX "QualificationApplicabilityScope_current_authority_key"
ON "QualificationApplicabilityScope"("tenantId", "currentAuthorityId", "currentAuthorityVersion");
CREATE UNIQUE INDEX "QualificationApplicabilityScope_exact_key"
ON "QualificationApplicabilityScope"(
  "tenantId", "assetAuthorityBindingId", "exactAssetId", "artworkMasterId", "artworkMasterVersion",
  "productId", "productVersion", "productDefinitionVersion", "variantId", "variantVersion", "variantDefinitionVersion",
  "surfaceId", "surfaceVersion", "surfaceDefinitionVersion", "nationalEditionId", "nationalEditionVersion",
  "nationalEditionDefinitionVersion", "manufacturingAuthority", "manufacturingCapabilityId",
  "manufacturingCapabilityVersion", "policyAuthority", "policyId", "policyVersion", "qualificationVersion"
) NULLS NOT DISTINCT;
CREATE INDEX "QualificationApplicabilityScope_current_authority_idx"
ON "QualificationApplicabilityScope"("tenantId", "currentAuthorityId", "currentAuthorityVersion");

CREATE UNIQUE INDEX "QualificationAuthority_scope_version_key"
ON "QualificationAuthority"("tenantId", "applicabilityScopeId", "version");
CREATE UNIQUE INDEX "QualificationAuthority_predecessor_key"
ON "QualificationAuthority"("tenantId", "predecessorAuthorityId", "predecessorAuthorityVersion");
CREATE UNIQUE INDEX "QualificationAuthority_replacement_key"
ON "QualificationAuthority"("tenantId", "replacementAuthorityId", "replacementAuthorityVersion");
CREATE INDEX "QualificationAuthority_qualification_idx"
ON "QualificationAuthority"("tenantId", "qualificationId", "qualificationPersistenceVersion");
CREATE INDEX "QualificationAuthority_scope_lifecycle_idx"
ON "QualificationAuthority"("tenantId", "applicabilityScopeId", "lifecycle");

CREATE UNIQUE INDEX "QualificationAuthorityEvent_tenant_operation_key"
ON "QualificationAuthorityEvent"("tenantId", "operationId");
CREATE UNIQUE INDEX "QualificationAuthorityEvent_scope_version_key"
ON "QualificationAuthorityEvent"("tenantId", "applicabilityScopeId", "resultingAuthorityVersion");
CREATE INDEX "QualificationAuthorityEvent_scope_history_idx"
ON "QualificationAuthorityEvent"("tenantId", "applicabilityScopeId", "createdAt");

ALTER TABLE "QualificationApplicabilityScope"
  ADD CONSTRAINT "QualificationApplicabilityScope_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationApplicabilityScope_asset_binding_fkey"
  FOREIGN KEY ("tenantId", "assetAuthorityBindingId", "exactAssetId", "artworkMasterId", "artworkMasterVersion")
  REFERENCES "GalleryAssetAuthorityBinding"("tenantId", "id", "assetId", "masterId", "masterVersion")
  ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationApplicabilityScope_product_fkey"
  FOREIGN KEY ("tenantId", "productId", "productVersion", "productDefinitionVersion")
  REFERENCES "ProductDefinition"("tenantId", "id", "version", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationApplicabilityScope_variant_fkey"
  FOREIGN KEY ("tenantId", "variantId", "variantVersion", "productId", "productVersion", "variantDefinitionVersion")
  REFERENCES "ProductVariant"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationApplicabilityScope_surface_fkey"
  FOREIGN KEY ("tenantId", "surfaceId", "surfaceVersion", "productId", "productVersion", "variantId", "variantVersion", "surfaceDefinitionVersion")
  REFERENCES "ProductSurface"("tenantId", "id", "version", "productId", "productVersion", "variantId", "variantVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationApplicabilityScope_edition_fkey"
  FOREIGN KEY ("tenantId", "nationalEditionId", "nationalEditionVersion", "productId", "productVersion", "nationalEditionDefinitionVersion")
  REFERENCES "ProductNationalEdition"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QualificationAuthority"
  ADD CONSTRAINT "QualificationAuthority_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthority_scope_fkey"
  FOREIGN KEY ("tenantId", "applicabilityScopeId")
  REFERENCES "QualificationApplicabilityScope"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthority_qualification_fkey"
  FOREIGN KEY ("tenantId", "qualificationId", "qualificationPersistenceVersion")
  REFERENCES "ProductArtworkQualification"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthority_predecessor_fkey"
  FOREIGN KEY ("tenantId", "predecessorAuthorityId", "predecessorAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthority_replacement_fkey"
  FOREIGN KEY ("tenantId", "replacementAuthorityId", "replacementAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QualificationApplicabilityScope"
  ADD CONSTRAINT "QualificationApplicabilityScope_current_authority_fkey"
  FOREIGN KEY ("tenantId", "currentAuthorityId", "currentAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "QualificationAuthorityEvent"
  ADD CONSTRAINT "QualificationAuthorityEvent_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityEvent_scope_fkey"
  FOREIGN KEY ("tenantId", "applicabilityScopeId")
  REFERENCES "QualificationApplicabilityScope"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityEvent_previous_authority_fkey"
  FOREIGN KEY ("tenantId", "previousAuthorityId", "previousAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityEvent_resulting_authority_fkey"
  FOREIGN KEY ("tenantId", "resultingAuthorityId", "resultingAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
