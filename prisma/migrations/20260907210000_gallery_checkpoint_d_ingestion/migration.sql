CREATE TABLE "GalleryIngestionAttempt" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "retryOfAttemptId" TEXT,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "designId" TEXT NOT NULL,
  "nationalEditionId" TEXT,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "masterVersionRef" TEXT NOT NULL,
  "derivativeId" TEXT,
  "assetId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "checksum" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "byteSize" BIGINT NOT NULL,
  "storageReference" TEXT NOT NULL,
  "declaredFilename" TEXT,
  "provenance" JSONB NOT NULL,
  "validation" JSONB,
  "failureCode" TEXT,
  "resultingAssetId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),

  CONSTRAINT "GalleryIngestionAttempt_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryIngestionAttempt_tenantId_operationId_key"
ON "GalleryIngestionAttempt"("tenantId", "operationId");

CREATE INDEX "GalleryIngestionAttempt_tenantId_state_createdAt_idx"
ON "GalleryIngestionAttempt"("tenantId", "state", "createdAt");

CREATE INDEX "GalleryIngestionAttempt_tenantId_retryOfAttemptId_idx"
ON "GalleryIngestionAttempt"("tenantId", "retryOfAttemptId");

ALTER TABLE "GalleryIngestionAttempt"
ADD CONSTRAINT "GalleryIngestionAttempt_retryOf_fkey"
FOREIGN KEY ("tenantId", "retryOfAttemptId")
REFERENCES "GalleryIngestionAttempt"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "GalleryIngestionAttempt"
ADD CONSTRAINT "GalleryIngestionAttempt_resultingAsset_fkey"
FOREIGN KEY ("tenantId", "resultingAssetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "protect_gallery_ingestion_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery ingestion attempts are immutable history';
  END IF;
  IF OLD."state" IN ('COMPLETED', 'FAILED') THEN
    RAISE EXCEPTION 'Terminal Gallery ingestion attempts are immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','validation','failureCode','resultingAssetId',
              'updatedAt','startedAt','completedAt','failedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','validation','failureCode','resultingAssetId',
              'updatedAt','startedAt','completedAt','failedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery ingestion request identity is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryIngestionAttempt_history_guard"
BEFORE UPDATE OR DELETE ON "GalleryIngestionAttempt"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_ingestion_history"();