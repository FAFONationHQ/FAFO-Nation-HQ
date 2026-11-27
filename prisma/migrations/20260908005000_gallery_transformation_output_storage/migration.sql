ALTER TABLE "GalleryStorageOperation"
ADD COLUMN "transformationExecutionId" TEXT;

CREATE INDEX "GalleryStorageOperation_tenantId_transformationExecutionId_idx"
ON "GalleryStorageOperation"("tenantId", "transformationExecutionId");

CREATE UNIQUE INDEX "GalleryStorageOperation_one_primary_output_per_execution_key"
ON "GalleryStorageOperation"("tenantId", "transformationExecutionId")
WHERE "transformationExecutionId" IS NOT NULL AND "retryOfOperationId" IS NULL;

ALTER TABLE "GalleryStorageOperation"
ADD CONSTRAINT "GalleryStorageOperation_transformationExecution_fkey"
FOREIGN KEY ("tenantId", "transformationExecutionId")
REFERENCES "GalleryTransformationExecution"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "validate_gallery_transformation_output_storage"() RETURNS trigger AS $$
DECLARE
  execution "GalleryTransformationExecution"%ROWTYPE;
  prior "GalleryStorageOperation"%ROWTYPE;
BEGIN
  IF NEW."transformationExecutionId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO execution
  FROM "GalleryTransformationExecution"
  WHERE "tenantId" = NEW."tenantId" AND "id" = NEW."transformationExecutionId";

  IF NOT FOUND OR execution."state" <> 'ENGINE_SUCCEEDED'
     OR execution."outputChecksum" IS NULL OR execution."outputByteCount" IS NULL
     OR execution."outputMimeType" <> 'image/png' OR execution."resultEvidence" IS NULL
     OR NEW."state" <> 'PENDING' OR NEW."version" <> 0
     OR NEW."expectedChecksum" IS DISTINCT FROM execution."outputChecksum"
     OR NEW."expectedByteSize" IS DISTINCT FROM execution."outputByteCount"
     OR NEW."expectedMimeType" IS DISTINCT FROM execution."outputMimeType"
     OR NEW."declaredFilename" IS DISTINCT FROM 'transformed-output.png' THEN
    RAISE EXCEPTION 'Transformation output storage requires exact successful execution evidence';
  END IF;

  IF NEW."retryOfOperationId" IS NOT NULL THEN
    SELECT * INTO prior
    FROM "GalleryStorageOperation"
    WHERE "tenantId" = NEW."tenantId" AND "id" = NEW."retryOfOperationId";
    IF NOT FOUND OR prior."state" <> 'FAILED'
       OR prior."transformationExecutionId" IS DISTINCT FROM NEW."transformationExecutionId"
       OR prior."adapterKey" IS DISTINCT FROM NEW."adapterKey"
       OR prior."expectedChecksum" IS DISTINCT FROM NEW."expectedChecksum"
       OR prior."expectedByteSize" IS DISTINCT FROM NEW."expectedByteSize"
       OR prior."expectedMimeType" IS DISTINCT FROM NEW."expectedMimeType" THEN
      RAISE EXCEPTION 'Transformation output retry lineage is invalid';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryStorageOperation_transformation_output_guard"
BEFORE INSERT ON "GalleryStorageOperation"
FOR EACH ROW EXECUTE FUNCTION "validate_gallery_transformation_output_storage"();
