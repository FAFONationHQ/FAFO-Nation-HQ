CREATE TABLE "GalleryTransformationOperation" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "validationId" TEXT NOT NULL,
  "recipeVersion" TEXT NOT NULL,
  "recipeFingerprint" TEXT NOT NULL,
  "canonicalRecipe" JSONB NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryTransformationOperation_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryTransformationOperation_tenantId_operationId_key"
  ON "GalleryTransformationOperation"("tenantId", "operationId");
CREATE UNIQUE INDEX "GalleryTransformationOperation_tenantId_requestFingerprint_key"
  ON "GalleryTransformationOperation"("tenantId", "requestFingerprint");
CREATE INDEX "GalleryTransformationOperation_tenantId_validationId_createdAt_idx"
  ON "GalleryTransformationOperation"("tenantId", "validationId", "createdAt");
CREATE INDEX "GalleryTransformationOperation_tenantId_state_createdAt_idx"
  ON "GalleryTransformationOperation"("tenantId", "state", "createdAt");

ALTER TABLE "GalleryTransformationOperation"
  ADD CONSTRAINT "GalleryTransformationOperation_tenantId_validationId_fkey"
  FOREIGN KEY ("tenantId", "validationId")
  REFERENCES "GalleryBinaryValidation"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE OR REPLACE FUNCTION "protect_gallery_transformation_operation"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery transformation operation is immutable history';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN
      RAISE EXCEPTION 'Gallery transformation operation has no Shift 4 lifecycle transition';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."state" <> 'REGISTERED' OR NEW."version" <> 0
     OR NEW."requestFingerprint" !~ '^[0-9a-f]{64}$'
     OR NEW."recipeFingerprint" !~ '^[0-9a-f]{64}$'
     OR NEW."recipeVersion" <> 'gallery-transformation-recipe/v1'
     OR jsonb_typeof(NEW."canonicalRecipe") <> 'object'
     OR NEW."canonicalRecipe"->>'recipeVersion' <> NEW."recipeVersion"
     OR NEW."canonicalRecipe"->>'kind' <> 'CAPABILITY_PIPELINE'
     OR jsonb_typeof(NEW."canonicalRecipe"->'steps') <> 'array'
     OR jsonb_array_length(NEW."canonicalRecipe"->'steps') < 1
     OR jsonb_typeof(NEW."provenance") <> 'object'
     OR COALESCE(NEW."provenance"->>'evidenceReference', '') = ''
     OR COALESCE(NEW."provenance"->>'authorityReference', '') = ''
     OR COALESCE(NEW."provenance"->>'recordedAt', '') = ''
     OR NEW."updatedAt" <> NEW."createdAt" THEN
    RAISE EXCEPTION 'Invalid Gallery transformation operation registration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "GalleryBinaryValidation" validation
    WHERE validation."tenantId" = NEW."tenantId"
      AND validation."id" = NEW."validationId"
      AND validation."state" = 'VALID'
      AND validation."observedChecksum" IS NOT NULL
      AND validation."observedByteCount" IS NOT NULL
      AND validation."resultEvidence" IS NOT NULL
      AND validation."completedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Gallery transformation operation requires authoritative VALID binary evidence';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "protect_gallery_transformation_operation_trigger"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryTransformationOperation"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_transformation_operation"();
