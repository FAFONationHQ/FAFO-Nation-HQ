CREATE TABLE "GalleryBinaryValidation" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "ingestionAttemptId" TEXT NOT NULL,
  "validatorVersion" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "maxByteCount" BIGINT NOT NULL,
  "maxProbeBytes" INTEGER NOT NULL,
  "timeoutMs" INTEGER NOT NULL,
  "observedChecksum" TEXT,
  "observedByteCount" BIGINT,
  "detectedFormat" TEXT,
  "structuralFacts" JSONB,
  "resultEvidence" JSONB,
  "failureCode" TEXT,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),

  CONSTRAINT "GalleryBinaryValidation_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryBinaryValidation_tenantId_operationId_key"
ON "GalleryBinaryValidation"("tenantId", "operationId");

CREATE UNIQUE INDEX "GalleryBinaryValidation_tenantId_requestFingerprint_key"
ON "GalleryBinaryValidation"("tenantId", "requestFingerprint");

CREATE INDEX "GalleryBinaryValidation_tenantId_ingestionAttemptId_validatorVersion_createdAt_idx"
ON "GalleryBinaryValidation"("tenantId", "ingestionAttemptId", "validatorVersion", "createdAt");

CREATE INDEX "GalleryBinaryValidation_tenantId_state_createdAt_idx"
ON "GalleryBinaryValidation"("tenantId", "state", "createdAt");

ALTER TABLE "GalleryBinaryValidation"
ADD CONSTRAINT "GalleryBinaryValidation_ingestionAttempt_fkey"
FOREIGN KEY ("tenantId", "ingestionAttemptId")
REFERENCES "GalleryIngestionAttempt"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_gallery_binary_validation"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery binary validation evidence is immutable history';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'PENDING' OR NEW."version" <> 0
       OR NEW."observedChecksum" IS NOT NULL OR NEW."observedByteCount" IS NOT NULL
       OR NEW."detectedFormat" IS NOT NULL OR NEW."structuralFacts" IS NOT NULL
       OR NEW."resultEvidence" IS NOT NULL OR NEW."failureCode" IS NOT NULL
       OR NEW."completedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Gallery binary validation must begin pending';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "GalleryIngestionAttempt" ingestion
      JOIN "GalleryStorageOperation" storage
        ON storage."tenantId" = ingestion."tenantId"
       AND storage."id" = ingestion."storageOperationId"
      WHERE ingestion."tenantId" = NEW."tenantId"
        AND ingestion."id" = NEW."ingestionAttemptId"
        AND storage."state" = 'VERIFIED'
        AND storage."storageReference" = ingestion."storageReference"
        AND storage."observedChecksum" = ingestion."checksum"
        AND storage."observedMimeType" = ingestion."mimeType"
        AND storage."observedByteSize" = ingestion."byteSize"
        AND storage."verificationEvidence" IS NOT NULL
        AND storage."verifiedAt" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Gallery binary validation requires verified storage-linked ingestion';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."state" <> 'PENDING' THEN
    RAISE EXCEPTION 'Terminal Gallery binary validation evidence is immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','observedChecksum','observedByteCount','detectedFormat',
              'structuralFacts','resultEvidence','failureCode','updatedAt','completedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','observedChecksum','observedByteCount','detectedFormat',
              'structuralFacts','resultEvidence','failureCode','updatedAt','completedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery binary validation request identity is immutable';
  END IF;
  IF NEW."version" <> 1 OR NEW."state" NOT IN
     ('VALID','INVALID','UNSUPPORTED','UNKNOWN','INDETERMINATE','FAILED')
     OR NEW."resultEvidence" IS NULL OR NEW."completedAt" IS NULL THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'VALID' AND (
       NEW."observedChecksum" IS NULL OR NEW."observedByteCount" IS NULL
       OR NEW."detectedFormat" <> 'PNG' OR NEW."structuralFacts" IS NULL
       OR NEW."failureCode" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" IN ('INVALID','UNSUPPORTED','UNKNOWN') AND (
       NEW."observedChecksum" IS NULL OR NEW."observedByteCount" IS NULL
       OR NEW."failureCode" IS NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'UNSUPPORTED' AND NEW."detectedFormat" IS NULL THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'UNKNOWN' AND NEW."detectedFormat" IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" IN ('INDETERMINATE','FAILED') AND NEW."failureCode" IS NULL THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryBinaryValidation_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryBinaryValidation"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_binary_validation"();
