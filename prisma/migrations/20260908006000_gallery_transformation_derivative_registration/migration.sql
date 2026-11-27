CREATE TABLE "GalleryTransformationDerivativeRegistration" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "sourceAssetId" TEXT NOT NULL,
  "transformationExecutionId" TEXT NOT NULL,
  "outputStorageOperationId" TEXT NOT NULL,
  "outputIngestionAttemptId" TEXT NOT NULL,
  "outputValidationId" TEXT NOT NULL,
  "derivativeId" TEXT NOT NULL,
  "assetId" TEXT NOT NULL,
  "designId" TEXT NOT NULL,
  "nationalEditionId" TEXT,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "masterVersionRef" TEXT NOT NULL,
  "outputChecksum" TEXT NOT NULL,
  "outputMimeType" TEXT NOT NULL,
  "outputByteSize" BIGINT NOT NULL,
  "outputStorageReference" TEXT NOT NULL,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "GalleryTransformationDerivativeRegistration_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GTDR_tenant_operation_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "operationId");
CREATE UNIQUE INDEX "GTDR_tenant_fingerprint_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "requestFingerprint");
CREATE UNIQUE INDEX "GTDR_tenant_execution_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "transformationExecutionId");
CREATE UNIQUE INDEX "GTDR_tenant_storage_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "outputStorageOperationId");
CREATE UNIQUE INDEX "GTDR_tenant_ingestion_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "outputIngestionAttemptId");
CREATE UNIQUE INDEX "GTDR_tenant_validation_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "outputValidationId");
CREATE UNIQUE INDEX "GTDR_tenant_derivative_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "derivativeId");
CREATE UNIQUE INDEX "GTDR_tenant_asset_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "assetId");
CREATE UNIQUE INDEX "GTDR_derivative_lineage_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "derivativeId", "masterId", "masterVersion");
CREATE UNIQUE INDEX "GTDR_asset_lineage_key"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "assetId", "masterId", "masterVersion");
CREATE INDEX "GalleryTransformationDerivativeRegistration_source_idx"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "sourceAssetId", "masterId", "masterVersion");
CREATE INDEX "GalleryTransformationDerivativeRegistration_lineage_idx"
ON "GalleryTransformationDerivativeRegistration"("tenantId", "masterId", "masterVersion", "createdAt");

ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_source_asset_fkey"
FOREIGN KEY ("tenantId", "sourceAssetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_output_asset_fkey"
FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_execution_fkey"
FOREIGN KEY ("tenantId", "transformationExecutionId")
REFERENCES "GalleryTransformationExecution"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_storage_fkey"
FOREIGN KEY ("tenantId", "outputStorageOperationId")
REFERENCES "GalleryStorageOperation"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_ingestion_fkey"
FOREIGN KEY ("tenantId", "outputIngestionAttemptId")
REFERENCES "GalleryIngestionAttempt"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_validation_fkey"
FOREIGN KEY ("tenantId", "outputValidationId")
REFERENCES "GalleryBinaryValidation"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryTransformationDerivativeRegistration"
ADD CONSTRAINT "GTDR_derivative_fkey"
FOREIGN KEY ("tenantId", "derivativeId", "masterId", "masterVersion")
REFERENCES "GalleryDerivative"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_gallery_transformation_derivative_registration"() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Transformation derivative registration is immutable history';
  END IF;

  IF NEW."masterVersion" < 1 OR NEW."outputByteSize" <= 0
     OR NEW."outputMimeType" <> 'image/png'
     OR NEW."outputChecksum" !~ '^sha256:[0-9a-f]{64}$'
     OR jsonb_typeof(NEW."provenance") <> 'object'
     OR NOT (NEW."provenance" ? 'evidenceReference')
     OR NOT (NEW."provenance" ? 'authorityReference')
     OR NOT (NEW."provenance" ? 'recordedAt') THEN
    RAISE EXCEPTION 'Transformation derivative registration shape is invalid';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM "GalleryTransformationExecution" execution
    JOIN "GalleryTransformationOperation" transformation
      ON transformation."tenantId" = execution."tenantId"
     AND transformation."id" = execution."transformationId"
    JOIN "GalleryBinaryValidation" source_validation
      ON source_validation."tenantId" = transformation."tenantId"
     AND source_validation."id" = transformation."validationId"
    JOIN "GalleryIngestionAttempt" source_ingestion
      ON source_ingestion."tenantId" = source_validation."tenantId"
     AND source_ingestion."id" = source_validation."ingestionAttemptId"
    JOIN "GalleryAsset" source_asset
      ON source_asset."tenantId" = source_ingestion."tenantId"
     AND source_asset."id" = source_ingestion."resultingAssetId"
     AND source_asset."masterId" = source_ingestion."masterId"
     AND source_asset."masterVersion" = source_ingestion."masterVersion"
    JOIN "GalleryStorageOperation" output_storage
      ON output_storage."tenantId" = execution."tenantId"
     AND output_storage."transformationExecutionId" = execution."id"
    JOIN "GalleryIngestionAttempt" output_ingestion
      ON output_ingestion."tenantId" = output_storage."tenantId"
     AND output_ingestion."storageOperationId" = output_storage."id"
    JOIN "GalleryBinaryValidation" output_validation
      ON output_validation."tenantId" = output_ingestion."tenantId"
     AND output_validation."ingestionAttemptId" = output_ingestion."id"
    JOIN "GalleryDerivative" derivative
      ON derivative."tenantId" = source_asset."tenantId"
     AND derivative."masterId" = source_asset."masterId"
     AND derivative."masterVersion" = source_asset."masterVersion"
    JOIN "GalleryAsset" output_asset
      ON output_asset."tenantId" = derivative."tenantId"
     AND output_asset."derivativeId" = derivative."id"
     AND output_asset."masterId" = derivative."masterId"
     AND output_asset."masterVersion" = derivative."masterVersion"
    JOIN "GalleryProductionMaster" master
      ON master."tenantId" = source_asset."tenantId"
     AND master."id" = source_asset."masterId"
    JOIN "GalleryMasterVersion" master_version
      ON master_version."tenantId" = source_asset."tenantId"
     AND master_version."masterId" = source_asset."masterId"
     AND master_version."version" = source_asset."masterVersion"
    WHERE execution."tenantId" = NEW."tenantId"
      AND execution."id" = NEW."transformationExecutionId"
      AND execution."state" = 'ENGINE_SUCCEEDED'
      AND execution."version" = 1
      AND execution."outputChecksum" = NEW."outputChecksum"
      AND execution."outputByteCount" = NEW."outputByteSize"
      AND execution."outputMimeType" = NEW."outputMimeType"
      AND execution."resultEvidence" IS NOT NULL
      AND transformation."state" = 'REGISTERED'
      AND transformation."version" = 0
      AND source_validation."state" = 'VALID'
      AND source_ingestion."state" = 'COMPLETED'
      AND source_ingestion."resultingAssetId" = NEW."sourceAssetId"
      AND source_asset."id" = NEW."sourceAssetId"
      AND source_asset."checksum" = source_validation."observedChecksum"
      AND source_asset."byteSize" = source_validation."observedByteCount"
      AND output_storage."id" = NEW."outputStorageOperationId"
      AND output_storage."state" = 'VERIFIED'
      AND output_storage."storageReference" = NEW."outputStorageReference"
      AND output_storage."observedChecksum" = NEW."outputChecksum"
      AND output_storage."observedMimeType" = NEW."outputMimeType"
      AND output_storage."observedByteSize" = NEW."outputByteSize"
      AND output_storage."verificationEvidence" IS NOT NULL
      AND output_ingestion."id" = NEW."outputIngestionAttemptId"
      AND output_ingestion."designId" = NEW."designId"
      AND output_ingestion."nationalEditionId" IS NOT DISTINCT FROM NEW."nationalEditionId"
      AND output_ingestion."masterId" = NEW."masterId"
      AND output_ingestion."masterVersion" = NEW."masterVersion"
      AND output_ingestion."masterVersionRef" = NEW."masterVersionRef"
      AND output_ingestion."derivativeId" = NEW."derivativeId"
      AND output_ingestion."assetId" = NEW."assetId"
      AND output_ingestion."role" = 'METHOD_DERIVATIVE'
      AND output_ingestion."checksum" = NEW."outputChecksum"
      AND output_ingestion."mimeType" = NEW."outputMimeType"
      AND output_ingestion."byteSize" = NEW."outputByteSize"
      AND output_ingestion."storageReference" = NEW."outputStorageReference"
      AND output_validation."id" = NEW."outputValidationId"
      AND output_validation."state" = 'VALID'
      AND output_validation."version" = 1
      AND output_validation."detectedFormat" = 'PNG'
      AND output_validation."observedChecksum" = NEW."outputChecksum"
      AND output_validation."observedByteCount" = NEW."outputByteSize"
      AND output_validation."structuralFacts" IS NOT NULL
      AND output_validation."resultEvidence" IS NOT NULL
      AND derivative."id" = NEW."derivativeId"
      AND output_asset."id" = NEW."assetId"
      AND output_asset."role" = 'METHOD_DERIVATIVE'
      AND output_asset."checksum" = NEW."outputChecksum"
      AND output_asset."mimeType" = NEW."outputMimeType"
      AND output_asset."byteSize" = NEW."outputByteSize"
      AND output_asset."storageReference" = NEW."outputStorageReference"
      AND master."designId" = NEW."designId"
      AND master."nationalEditionId" IS NOT DISTINCT FROM NEW."nationalEditionId"
      AND source_asset."masterId" = NEW."masterId"
      AND source_asset."masterVersion" = NEW."masterVersion"
      AND master_version."versionRef" = NEW."masterVersionRef"
  ) THEN
    RAISE EXCEPTION 'Transformation derivative registration provenance is invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryTransformationDerivativeRegistration_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryTransformationDerivativeRegistration"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_transformation_derivative_registration"();
