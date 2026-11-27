CREATE TABLE "GalleryTransformationExecution" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "transformationId" TEXT NOT NULL,
  "retryOfExecutionId" TEXT,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "engineKey" TEXT NOT NULL,
  "engineVersion" TEXT NOT NULL,
  "engineCapabilities" JSONB NOT NULL,
  "maxInputBytes" BIGINT NOT NULL,
  "maxOutputBytes" BIGINT NOT NULL,
  "maxWidth" INTEGER NOT NULL,
  "maxHeight" INTEGER NOT NULL,
  "maxPixels" BIGINT NOT NULL,
  "timeoutMs" INTEGER NOT NULL,
  "inputChecksum" TEXT NOT NULL,
  "inputByteCount" BIGINT NOT NULL,
  "outputChecksum" TEXT,
  "outputByteCount" BIGINT,
  "outputMimeType" TEXT,
  "outputWidth" INTEGER,
  "outputHeight" INTEGER,
  "resultEvidence" JSONB,
  "failureCode" TEXT,
  "failureEvidence" JSONB,
  "uncertaintyEvidence" JSONB,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3) NOT NULL,
  "claimExpiresAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "GalleryTransformationExecution_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryTransformationExecution_tenantId_operationId_key"
  ON "GalleryTransformationExecution"("tenantId", "operationId");
CREATE UNIQUE INDEX "GalleryTransformationExecution_tenantId_requestFingerprint_key"
  ON "GalleryTransformationExecution"("tenantId", "requestFingerprint");
CREATE INDEX "GalleryTransformationExecution_tenantId_transformationId_state_createdAt_idx"
  ON "GalleryTransformationExecution"("tenantId", "transformationId", "state", "createdAt");
CREATE INDEX "GalleryTransformationExecution_tenantId_retryOfExecutionId_idx"
  ON "GalleryTransformationExecution"("tenantId", "retryOfExecutionId");
CREATE INDEX "GalleryTransformationExecution_tenantId_state_claimExpiresAt_idx"
  ON "GalleryTransformationExecution"("tenantId", "state", "claimExpiresAt");

ALTER TABLE "GalleryTransformationExecution"
  ADD CONSTRAINT "GalleryTransformationExecution_transformation_fkey"
  FOREIGN KEY ("tenantId", "transformationId")
  REFERENCES "GalleryTransformationOperation"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "GalleryTransformationExecution"
  ADD CONSTRAINT "GalleryTransformationExecution_retryOf_fkey"
  FOREIGN KEY ("tenantId", "retryOfExecutionId")
  REFERENCES "GalleryTransformationExecution"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_gallery_transformation_execution"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery transformation executions are immutable history';
  END IF;

  IF NEW."maxInputBytes" <= 0 OR NEW."maxInputBytes" > 26214400
     OR NEW."maxOutputBytes" <= 0 OR NEW."maxOutputBytes" > 26214400
     OR NEW."maxWidth" <= 0 OR NEW."maxWidth" > 8192
     OR NEW."maxHeight" <= 0 OR NEW."maxHeight" > 8192
     OR NEW."maxPixels" <= 0 OR NEW."maxPixels" > 16777216
     OR NEW."timeoutMs" <= 0 OR NEW."timeoutMs" > 30000
     OR NEW."inputChecksum" !~ '^sha256:[0-9a-f]{64}$'
     OR NEW."inputByteCount" <= 0
     OR jsonb_typeof(NEW."engineCapabilities") <> 'object'
     OR COALESCE(NEW."engineCapabilities"->>'engineKey', '') <> NEW."engineKey"
     OR COALESCE(NEW."engineCapabilities"->>'engineVersion', '') <> NEW."engineVersion"
     OR jsonb_typeof(NEW."provenance") <> 'object'
     OR COALESCE(NEW."provenance"->>'evidenceReference', '') = ''
     OR COALESCE(NEW."provenance"->>'authorityReference', '') = ''
     OR COALESCE(NEW."provenance"->>'recordedAt', '') = '' THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution material';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'CLAIMED' OR NEW."version" <> 0
       OR NEW."claimExpiresAt" <= NEW."claimedAt"
       OR NEW."updatedAt" <> NEW."claimedAt"
       OR NEW."outputChecksum" IS NOT NULL OR NEW."outputByteCount" IS NOT NULL
       OR NEW."outputMimeType" IS NOT NULL OR NEW."outputWidth" IS NOT NULL
       OR NEW."outputHeight" IS NOT NULL OR NEW."resultEvidence" IS NOT NULL
       OR NEW."failureCode" IS NOT NULL OR NEW."failureEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL OR NEW."completedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Gallery transformation execution must begin CLAIMED at version zero';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "GalleryTransformationOperation" operation
      JOIN "GalleryBinaryValidation" validation
        ON validation."tenantId" = operation."tenantId"
       AND validation."id" = operation."validationId"
      WHERE operation."tenantId" = NEW."tenantId"
        AND operation."id" = NEW."transformationId"
        AND operation."state" = 'REGISTERED'
        AND operation."version" = 0
        AND validation."state" = 'VALID'
        AND validation."observedChecksum" = NEW."inputChecksum"
        AND validation."observedByteCount" = NEW."inputByteCount"
        AND validation."detectedFormat" = 'PNG'
        AND validation."resultEvidence" IS NOT NULL
        AND validation."completedAt" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Gallery transformation execution requires exact authoritative VALID input';
    END IF;
    IF NEW."retryOfExecutionId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "GalleryTransformationExecution" prior
      WHERE prior."tenantId" = NEW."tenantId"
        AND prior."id" = NEW."retryOfExecutionId"
        AND prior."transformationId" = NEW."transformationId"
        AND prior."state" IN ('FAILED', 'UNCERTAIN')
    ) THEN
      RAISE EXCEPTION 'Invalid Gallery transformation execution retry lineage';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."state" <> 'CLAIMED' OR OLD."version" <> 0 THEN
    RAISE EXCEPTION 'Terminal Gallery transformation execution is immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','outputChecksum','outputByteCount','outputMimeType',
              'outputWidth','outputHeight','resultEvidence','failureCode','failureEvidence',
              'uncertaintyEvidence','updatedAt','completedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','outputChecksum','outputByteCount','outputMimeType',
              'outputWidth','outputHeight','resultEvidence','failureCode','failureEvidence',
              'uncertaintyEvidence','updatedAt','completedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery transformation execution identity is immutable';
  END IF;
  IF NEW."version" <> 1 OR NEW."state" NOT IN ('ENGINE_SUCCEEDED','FAILED','UNCERTAIN')
     OR NEW."completedAt" IS NULL THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution transition';
  END IF;
  IF NEW."state" = 'ENGINE_SUCCEEDED' AND (
       NEW."completedAt" > NEW."claimExpiresAt"
       OR NEW."outputChecksum" !~ '^sha256:[0-9a-f]{64}$'
       OR NEW."outputByteCount" <= 0 OR NEW."outputByteCount" > NEW."maxOutputBytes"
       OR NEW."outputMimeType" <> 'image/png'
       OR NEW."outputWidth" <= 0 OR NEW."outputWidth" > NEW."maxWidth"
       OR NEW."outputHeight" <= 0 OR NEW."outputHeight" > NEW."maxHeight"
       OR NEW."outputWidth"::bigint * NEW."outputHeight"::bigint > NEW."maxPixels"
       OR NEW."resultEvidence" IS NULL
       OR NEW."failureCode" IS NOT NULL OR NEW."failureEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution success';
  END IF;
  IF NEW."state" = 'FAILED' AND (
       NEW."failureCode" IS NULL OR NEW."failureEvidence" IS NULL
       OR NEW."outputChecksum" IS NOT NULL OR NEW."outputByteCount" IS NOT NULL
       OR NEW."outputMimeType" IS NOT NULL OR NEW."outputWidth" IS NOT NULL
       OR NEW."outputHeight" IS NOT NULL OR NEW."resultEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution failure';
  END IF;
  IF NEW."state" = 'UNCERTAIN' AND (
       NEW."uncertaintyEvidence" IS NULL OR NEW."failureCode" IS NOT NULL
       OR NEW."failureEvidence" IS NOT NULL OR NEW."outputChecksum" IS NOT NULL
       OR NEW."outputByteCount" IS NOT NULL OR NEW."outputMimeType" IS NOT NULL
       OR NEW."outputWidth" IS NOT NULL OR NEW."outputHeight" IS NOT NULL
       OR NEW."resultEvidence" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution uncertainty';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryTransformationExecution_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryTransformationExecution"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_transformation_execution"();
