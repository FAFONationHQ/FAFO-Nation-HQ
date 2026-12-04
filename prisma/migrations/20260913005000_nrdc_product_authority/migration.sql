BEGIN;

DO $$
BEGIN
  IF to_regclass('public."Tenant"') IS NULL
    OR to_regclass('public."GalleryAsset"') IS NULL THEN
    RAISE EXCEPTION 'Package 1B precondition failed: Tenant or Gallery lineage authority is absent';
  END IF;
  IF to_regclass('public."ProductDefinition"') IS NOT NULL
    OR to_regclass('public."ProductArtworkQualification"') IS NOT NULL
    OR to_regtype('public."ProductQualificationState"') IS NOT NULL THEN
    RAISE EXCEPTION 'Package 1B precondition failed: product authority already exists';
  END IF;
END $$;

CREATE TYPE "ProductDefinitionLifecycle" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED', 'WITHDRAWN');
CREATE TYPE "ProductCollectionMemberKind" AS ENUM ('PRODUCT', 'VARIANT');
CREATE TYPE "ProductQualificationState" AS ENUM ('COMPATIBLE', 'INCOMPATIBLE', 'REQUIRES_REVIEW', 'UNKNOWN', 'STALE', 'WITHDRAWN');

CREATE TABLE "ProductDefinition" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "definitionVersion" TEXT NOT NULL,
  "lifecycle" "ProductDefinitionLifecycle" NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "declaredVariantIds" JSONB NOT NULL,
  "declaredNationalEditionIds" JSONB NOT NULL,
  "declaredCollectionIds" JSONB NOT NULL,
  "providerMappings" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductDefinition_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductDefinition_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("definitionVersion") BETWEEN 1 AND 255 AND "definitionVersion" = btrim("definitionVersion")),
  CONSTRAINT "ProductDefinition_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductDefinition_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1)),
  CONSTRAINT "ProductDefinition_json_guard" CHECK (jsonb_typeof("declaredVariantIds") = 'array' AND jsonb_typeof("declaredNationalEditionIds") = 'array' AND jsonb_typeof("declaredCollectionIds") = 'array' AND jsonb_typeof("providerMappings") = 'array')
);

CREATE TABLE "ProductVariant" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "definitionVersion" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productVersion" INTEGER NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "declaredSurfaceIds" JSONB NOT NULL,
  "providerMappings" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductVariant_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductVariant_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("definitionVersion") BETWEEN 1 AND 255 AND "definitionVersion" = btrim("definitionVersion")),
  CONSTRAINT "ProductVariant_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductVariant_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1)),
  CONSTRAINT "ProductVariant_json_guard" CHECK (jsonb_typeof("declaredSurfaceIds") = 'array' AND jsonb_typeof("providerMappings") = 'array')
);

CREATE TABLE "ProductSurface" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "definitionVersion" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productVersion" INTEGER NOT NULL,
  "variantId" TEXT NOT NULL,
  "variantVersion" INTEGER NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductSurface_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductSurface_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("definitionVersion") BETWEEN 1 AND 255 AND "definitionVersion" = btrim("definitionVersion")),
  CONSTRAINT "ProductSurface_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductSurface_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1))
);

CREATE TABLE "ProductNationalEdition" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "definitionVersion" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productVersion" INTEGER NOT NULL,
  "editionCode" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductNationalEdition_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductNationalEdition_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("definitionVersion") BETWEEN 1 AND 255 AND "definitionVersion" = btrim("definitionVersion") AND length("editionCode") BETWEEN 1 AND 64 AND "editionCode" = btrim("editionCode")),
  CONSTRAINT "ProductNationalEdition_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductNationalEdition_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1))
);

CREATE TABLE "ProductCollection" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "definitionVersion" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductCollection_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductCollection_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("definitionVersion") BETWEEN 1 AND 255 AND "definitionVersion" = btrim("definitionVersion")),
  CONSTRAINT "ProductCollection_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductCollection_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1))
);

CREATE TABLE "ProductCollectionMembership" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "collectionId" TEXT NOT NULL,
  "collectionVersion" INTEGER NOT NULL,
  "memberKind" "ProductCollectionMemberKind" NOT NULL,
  "productId" TEXT NOT NULL,
  "productVersion" INTEGER NOT NULL,
  "variantId" TEXT,
  "variantVersion" INTEGER,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductCollectionMembership_pkey" PRIMARY KEY ("tenantId", "id"),
  CONSTRAINT "ProductCollectionMembership_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id")),
  CONSTRAINT "ProductCollectionMembership_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductCollectionMembership_shape_guard" CHECK (("memberKind" = 'PRODUCT' AND "variantId" IS NULL AND "variantVersion" IS NULL) OR ("memberKind" = 'VARIANT' AND "variantId" IS NOT NULL AND "variantVersion" IS NOT NULL))
);

CREATE TABLE "ProductArtworkQualification" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "decisionVersion" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "supersedesVersion" INTEGER,
  "state" "ProductQualificationState" NOT NULL,
  "artworkMasterAuthority" TEXT NOT NULL,
  "artworkMasterId" TEXT NOT NULL,
  "artworkMasterVersion" INTEGER NOT NULL,
  "artworkMasterVersionRef" TEXT NOT NULL,
  "exactAssetAuthority" TEXT NOT NULL,
  "exactAssetId" TEXT NOT NULL,
  "exactAssetVersion" TEXT NOT NULL,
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
  "evidence" JSONB NOT NULL,
  "dependencyProvenance" JSONB NOT NULL,
  "invalidationReason" TEXT,
  "decidedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductArtworkQualification_pkey" PRIMARY KEY ("tenantId", "id", "version"),
  CONSTRAINT "ProductArtworkQualification_identity_guard" CHECK (length("id") BETWEEN 1 AND 255 AND "id" = btrim("id") AND length("decisionVersion") BETWEEN 1 AND 255 AND "decisionVersion" = btrim("decisionVersion")),
  CONSTRAINT "ProductArtworkQualification_operation_guard" CHECK (length("operationId") BETWEEN 1 AND 255 AND "operationId" = btrim("operationId") AND length("requestFingerprint") BETWEEN 1 AND 500 AND "requestFingerprint" = btrim("requestFingerprint")),
  CONSTRAINT "ProductArtworkQualification_version_guard" CHECK (("version" = 1 AND "supersedesVersion" IS NULL) OR ("version" > 1 AND "supersedesVersion" = "version" - 1)),
  CONSTRAINT "ProductArtworkQualification_definition_versions_guard" CHECK (length("productDefinitionVersion") BETWEEN 1 AND 255 AND "productDefinitionVersion" = btrim("productDefinitionVersion") AND length("variantDefinitionVersion") BETWEEN 1 AND 255 AND "variantDefinitionVersion" = btrim("variantDefinitionVersion") AND length("surfaceDefinitionVersion") BETWEEN 1 AND 255 AND "surfaceDefinitionVersion" = btrim("surfaceDefinitionVersion")),
  CONSTRAINT "ProductArtworkQualification_edition_guard" CHECK (("nationalEditionId" IS NULL) = ("nationalEditionVersion" IS NULL) AND ("nationalEditionId" IS NULL) = ("nationalEditionDefinitionVersion" IS NULL) AND ("nationalEditionDefinitionVersion" IS NULL OR (length("nationalEditionDefinitionVersion") BETWEEN 1 AND 255 AND "nationalEditionDefinitionVersion" = btrim("nationalEditionDefinitionVersion")))),
  CONSTRAINT "ProductArtworkQualification_evidence_shape" CHECK (jsonb_typeof("evidence") = 'array' AND jsonb_typeof("dependencyProvenance") = 'array'),
  CONSTRAINT "ProductArtworkQualification_invalidation_reason" CHECK (("state" NOT IN ('STALE', 'WITHDRAWN')) OR (length("invalidationReason") BETWEEN 1 AND 500 AND "invalidationReason" = btrim("invalidationReason")))
);

CREATE UNIQUE INDEX "ProductDefinition_tenantId_operationId_key" ON "ProductDefinition"("tenantId", "operationId");
CREATE UNIQUE INDEX "ProductDefinition_exact_version_key" ON "ProductDefinition"("tenantId", "id", "version", "definitionVersion");
CREATE INDEX "ProductDefinition_tenantId_lifecycle_createdAt_idx" ON "ProductDefinition"("tenantId", "lifecycle", "createdAt");

CREATE UNIQUE INDEX "ProductVariant_tenantId_operationId_key" ON "ProductVariant"("tenantId", "operationId");
CREATE UNIQUE INDEX "ProductVariant_exact_product_key" ON "ProductVariant"("tenantId", "id", "version", "productId", "productVersion");
CREATE UNIQUE INDEX "ProductVariant_exact_definition_key" ON "ProductVariant"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion");
CREATE INDEX "ProductVariant_tenantId_product_idx" ON "ProductVariant"("tenantId", "productId", "productVersion");

CREATE UNIQUE INDEX "ProductSurface_tenantId_operationId_key" ON "ProductSurface"("tenantId", "operationId");
CREATE UNIQUE INDEX "ProductSurface_exact_variant_key" ON "ProductSurface"("tenantId", "id", "version", "productId", "productVersion", "variantId", "variantVersion");
CREATE UNIQUE INDEX "ProductSurface_exact_definition_key" ON "ProductSurface"("tenantId", "id", "version", "productId", "productVersion", "variantId", "variantVersion", "definitionVersion");
CREATE INDEX "ProductSurface_tenantId_variant_idx" ON "ProductSurface"("tenantId", "variantId", "variantVersion");

CREATE UNIQUE INDEX "ProductNationalEdition_tenantId_operationId_key" ON "ProductNationalEdition"("tenantId", "operationId");
CREATE UNIQUE INDEX "ProductNationalEdition_exact_product_key" ON "ProductNationalEdition"("tenantId", "id", "version", "productId", "productVersion");
CREATE UNIQUE INDEX "ProductNationalEdition_exact_definition_key" ON "ProductNationalEdition"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion");
CREATE INDEX "ProductNationalEdition_product_edition_idx" ON "ProductNationalEdition"("tenantId", "productId", "productVersion", "editionCode");

CREATE UNIQUE INDEX "ProductCollection_tenantId_operationId_key" ON "ProductCollection"("tenantId", "operationId");
CREATE INDEX "ProductCollection_tenantId_id_version_idx" ON "ProductCollection"("tenantId", "id", "version");

CREATE UNIQUE INDEX "ProductCollectionMembership_tenantId_operationId_key" ON "ProductCollectionMembership"("tenantId", "operationId");
CREATE UNIQUE INDEX "ProductCollectionMembership_product_member_key" ON "ProductCollectionMembership"("tenantId", "collectionId", "collectionVersion", "productId", "productVersion") WHERE "memberKind" = 'PRODUCT';
CREATE UNIQUE INDEX "ProductCollectionMembership_variant_member_key" ON "ProductCollectionMembership"("tenantId", "collectionId", "collectionVersion", "variantId", "variantVersion") WHERE "memberKind" = 'VARIANT';
CREATE INDEX "ProductCollectionMembership_collection_idx" ON "ProductCollectionMembership"("tenantId", "collectionId", "collectionVersion");

CREATE UNIQUE INDEX "ProductArtworkQualification_tenantId_operationId_key" ON "ProductArtworkQualification"("tenantId", "operationId");
CREATE INDEX "ProductArtworkQualification_product_state_idx" ON "ProductArtworkQualification"("tenantId", "productId", "productVersion", "state");
CREATE INDEX "ProductArtworkQualification_asset_idx" ON "ProductArtworkQualification"("tenantId", "exactAssetId", "artworkMasterId", "artworkMasterVersion");

ALTER TABLE "ProductDefinition"
  ADD CONSTRAINT "ProductDefinition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductVariant"
  ADD CONSTRAINT "ProductVariant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductVariant_product_fkey" FOREIGN KEY ("tenantId", "productId", "productVersion") REFERENCES "ProductDefinition"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductSurface"
  ADD CONSTRAINT "ProductSurface_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductSurface_variant_fkey" FOREIGN KEY ("tenantId", "variantId", "variantVersion", "productId", "productVersion") REFERENCES "ProductVariant"("tenantId", "id", "version", "productId", "productVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductNationalEdition"
  ADD CONSTRAINT "ProductNationalEdition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductNationalEdition_product_fkey" FOREIGN KEY ("tenantId", "productId", "productVersion") REFERENCES "ProductDefinition"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductCollection"
  ADD CONSTRAINT "ProductCollection_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductCollectionMembership"
  ADD CONSTRAINT "ProductCollectionMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductCollectionMembership_collection_fkey" FOREIGN KEY ("tenantId", "collectionId", "collectionVersion") REFERENCES "ProductCollection"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductCollectionMembership_product_fkey" FOREIGN KEY ("tenantId", "productId", "productVersion") REFERENCES "ProductDefinition"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductCollectionMembership_variant_fkey" FOREIGN KEY ("tenantId", "variantId", "variantVersion", "productId", "productVersion") REFERENCES "ProductVariant"("tenantId", "id", "version", "productId", "productVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ProductArtworkQualification"
  ADD CONSTRAINT "ProductArtworkQualification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductArtworkQualification_gallery_asset_fkey" FOREIGN KEY ("tenantId", "exactAssetId", "artworkMasterId", "artworkMasterVersion") REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductArtworkQualification_product_fkey" FOREIGN KEY ("tenantId", "productId", "productVersion", "productDefinitionVersion") REFERENCES "ProductDefinition"("tenantId", "id", "version", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductArtworkQualification_variant_fkey" FOREIGN KEY ("tenantId", "variantId", "variantVersion", "productId", "productVersion", "variantDefinitionVersion") REFERENCES "ProductVariant"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductArtworkQualification_surface_fkey" FOREIGN KEY ("tenantId", "surfaceId", "surfaceVersion", "productId", "productVersion", "variantId", "variantVersion", "surfaceDefinitionVersion") REFERENCES "ProductSurface"("tenantId", "id", "version", "productId", "productVersion", "variantId", "variantVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "ProductArtworkQualification_edition_fkey" FOREIGN KEY ("tenantId", "nationalEditionId", "nationalEditionVersion", "productId", "productVersion", "nationalEditionDefinitionVersion") REFERENCES "ProductNationalEdition"("tenantId", "id", "version", "productId", "productVersion", "definitionVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "ProductQualification_current_evidence"(evidence JSONB, decided_at TIMESTAMP(3))
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  item JSONB;
BEGIN
  IF jsonb_typeof(evidence) <> 'array' OR jsonb_array_length(evidence) = 0 THEN
    RETURN FALSE;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(evidence)
  LOOP
    IF item->>'source' <> 'AUTHORITATIVE'
      OR item->>'state' <> 'CURRENT'
      OR length(btrim(COALESCE(item#>>'{evidence,authority}', ''))) = 0
      OR length(btrim(COALESCE(item#>>'{evidence,id}', ''))) = 0
      OR length(btrim(COALESCE(item#>>'{evidence,version}', ''))) = 0
      OR (item->>'freshUntil')::TIMESTAMPTZ <= decided_at AT TIME ZONE 'UTC' THEN
      RETURN FALSE;
    END IF;
  END LOOP;
  RETURN TRUE;
EXCEPTION WHEN OTHERS THEN
  RETURN FALSE;
END;
$$;

ALTER TABLE "ProductArtworkQualification"
  ADD CONSTRAINT "ProductArtworkQualification_compatible_evidence_guard"
  CHECK ("state" <> 'COMPATIBLE' OR "ProductQualification_current_evidence"("evidence", "decidedAt"));

CREATE FUNCTION "ProductAuthority_version_guard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  latest_version INTEGER;
  latest_terminal BOOLEAN := FALSE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(TG_TABLE_NAME || ':' || NEW."tenantId" || ':' || NEW."id", 0));
  IF TG_TABLE_NAME = 'ProductDefinition' THEN
    SELECT "version", "lifecycle" = 'WITHDRAWN' INTO latest_version, latest_terminal
      FROM "ProductDefinition" WHERE "tenantId" = NEW."tenantId" AND "id" = NEW."id" ORDER BY "version" DESC LIMIT 1;
  ELSIF TG_TABLE_NAME = 'ProductArtworkQualification' THEN
    SELECT "version", "state" = 'WITHDRAWN' INTO latest_version, latest_terminal
      FROM "ProductArtworkQualification" WHERE "tenantId" = NEW."tenantId" AND "id" = NEW."id" ORDER BY "version" DESC LIMIT 1;
  ELSE
    EXECUTE format('SELECT "version" FROM %I WHERE "tenantId" = $1 AND "id" = $2 ORDER BY "version" DESC LIMIT 1', TG_TABLE_NAME)
      INTO latest_version USING NEW."tenantId", NEW."id";
  END IF;
  IF latest_terminal THEN
    RAISE EXCEPTION '% authority is terminally withdrawn', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF latest_version IS NULL THEN
    IF NEW."version" <> 1 OR NEW."supersedesVersion" IS NOT NULL THEN
      RAISE EXCEPTION '% first version must be 1 with no predecessor', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."version" <> latest_version + 1 OR NEW."supersedesVersion" <> latest_version THEN
    RAISE EXCEPTION '% version conflict', TG_TABLE_NAME USING ERRCODE = '40001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "ProductAuthority_immutable_guard"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION '% history is immutable', TG_TABLE_NAME USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "ProductDefinition_version_guard_trigger" BEFORE INSERT ON "ProductDefinition" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();
CREATE TRIGGER "ProductVariant_version_guard_trigger" BEFORE INSERT ON "ProductVariant" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();
CREATE TRIGGER "ProductSurface_version_guard_trigger" BEFORE INSERT ON "ProductSurface" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();
CREATE TRIGGER "ProductNationalEdition_version_guard_trigger" BEFORE INSERT ON "ProductNationalEdition" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();
CREATE TRIGGER "ProductCollection_version_guard_trigger" BEFORE INSERT ON "ProductCollection" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();
CREATE TRIGGER "ProductArtworkQualification_version_guard_trigger" BEFORE INSERT ON "ProductArtworkQualification" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_version_guard"();

CREATE TRIGGER "ProductDefinition_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductDefinition" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductVariant_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductVariant" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductSurface_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductSurface" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductNationalEdition_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductNationalEdition" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductCollection_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductCollection" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductCollectionMembership_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductCollectionMembership" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();
CREATE TRIGGER "ProductArtworkQualification_immutable_trigger" BEFORE UPDATE OR DELETE ON "ProductArtworkQualification" FOR EACH ROW EXECUTE FUNCTION "ProductAuthority_immutable_guard"();

COMMIT;
