CREATE TABLE "GalleryStorageOperation" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "retryOfOperationId" TEXT,
  "adapterKey" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "expectedChecksum" TEXT,
  "expectedMimeType" TEXT,
  "expectedByteSize" BIGINT,
  "declaredFilename" TEXT,
  "storageReference" TEXT,
  "storageReceipt" TEXT,
  "observedChecksum" TEXT,
  "observedMimeType" TEXT,
  "observedByteSize" BIGINT,
  "provenance" JSONB NOT NULL,
  "uncertaintyEvidence" JSONB,
  "verificationEvidence" JSONB,
  "failureCode" TEXT,
  "failureEvidence" JSONB,
  "orphanEvidence" JSONB,
  "cleanupEvidence" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "uncertainAt" TIMESTAMP(3),
  "verifiedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "orphanedAt" TIMESTAMP(3),
  "cleanupRequestedAt" TIMESTAMP(3),

  CONSTRAINT "GalleryStorageOperation_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryStorageOperation_tenantId_operationId_key"
ON "GalleryStorageOperation"("tenantId", "operationId");

CREATE INDEX "GalleryStorageOperation_tenantId_state_createdAt_idx"
ON "GalleryStorageOperation"("tenantId", "state", "createdAt");

CREATE INDEX "GalleryStorageOperation_tenantId_retryOfOperationId_idx"
ON "GalleryStorageOperation"("tenantId", "retryOfOperationId");

CREATE INDEX "GalleryStorageOperation_tenantId_storageReference_idx"
ON "GalleryStorageOperation"("tenantId", "storageReference");

ALTER TABLE "GalleryStorageOperation"
ADD CONSTRAINT "GalleryStorageOperation_retryOf_fkey"
FOREIGN KEY ("tenantId", "retryOfOperationId")
REFERENCES "GalleryStorageOperation"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "protect_gallery_storage_operation_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery storage operations are immutable history';
  END IF;
  IF OLD."state" IN ('VERIFIED', 'FAILED', 'CLEANUP_PENDING') THEN
    RAISE EXCEPTION 'Terminal Gallery storage operations are immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','storageReference','storageReceipt',
              'observedChecksum','observedMimeType','observedByteSize',
              'uncertaintyEvidence','verificationEvidence','failureCode',
              'failureEvidence','orphanEvidence','cleanupEvidence','updatedAt',
              'uncertainAt','verifiedAt','failedAt','orphanedAt',
              'cleanupRequestedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','storageReference','storageReceipt',
              'observedChecksum','observedMimeType','observedByteSize',
              'uncertaintyEvidence','verificationEvidence','failureCode',
              'failureEvidence','orphanEvidence','cleanupEvidence','updatedAt',
              'uncertainAt','verifiedAt','failedAt','orphanedAt',
              'cleanupRequestedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery storage operation request identity is immutable';
  END IF;
  IF NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Gallery storage operation version must advance exactly once';
  END IF;

  IF OLD."state" = 'PENDING' AND NEW."state" = 'UNCERTAIN'
     AND NEW."uncertaintyEvidence" IS NOT NULL AND NEW."uncertainAt" IS NOT NULL
     AND NEW."storageReference" IS NULL AND NEW."verificationEvidence" IS NULL
     AND NEW."failureCode" IS NULL AND NEW."orphanEvidence" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" IN ('PENDING', 'UNCERTAIN') AND NEW."state" = 'VERIFIED'
     AND NEW."storageReference" IS NOT NULL AND NEW."storageReceipt" IS NOT NULL
     AND NEW."observedChecksum" IS NOT NULL AND NEW."observedMimeType" IS NOT NULL
     AND NEW."observedByteSize" IS NOT NULL AND NEW."verificationEvidence" IS NOT NULL
     AND NEW."verifiedAt" IS NOT NULL AND NEW."failureCode" IS NULL
     AND NEW."orphanEvidence" IS NULL AND NEW."cleanupEvidence" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" IN ('PENDING', 'UNCERTAIN') AND NEW."state" = 'FAILED'
     AND NEW."failureCode" IS NOT NULL AND NEW."failureEvidence" IS NOT NULL
     AND NEW."failedAt" IS NOT NULL AND NEW."storageReference" IS NULL
     AND NEW."verificationEvidence" IS NULL AND NEW."orphanEvidence" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'UNCERTAIN' AND NEW."state" = 'ORPHANED'
     AND NEW."storageReference" IS NOT NULL AND NEW."storageReceipt" IS NOT NULL
     AND NEW."orphanEvidence" IS NOT NULL AND NEW."orphanedAt" IS NOT NULL
     AND NEW."verificationEvidence" IS NULL AND NEW."failureCode" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'ORPHANED' AND NEW."state" = 'CLEANUP_PENDING'
     AND NEW."cleanupEvidence" IS NOT NULL AND NEW."cleanupRequestedAt" IS NOT NULL
     AND NEW."verificationEvidence" IS NULL AND NEW."failureCode" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid Gallery storage operation state transition';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryStorageOperation_history_guard"
BEFORE UPDATE OR DELETE ON "GalleryStorageOperation"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_storage_operation_history"();
