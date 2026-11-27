ALTER TABLE "GalleryIngestionAttempt"
ADD COLUMN "storageOperationId" TEXT;

CREATE UNIQUE INDEX "GalleryIngestionAttempt_tenantId_storageOperationId_key"
ON "GalleryIngestionAttempt"("tenantId", "storageOperationId");

ALTER TABLE "GalleryIngestionAttempt"
ADD CONSTRAINT "GalleryIngestionAttempt_storageOperation_fkey"
FOREIGN KEY ("tenantId", "storageOperationId")
REFERENCES "GalleryStorageOperation"("tenantId", "id")
ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "enforce_gallery_storage_ingestion_bridge"() RETURNS trigger AS $$
BEGIN
  IF NEW."storageOperationId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND (NEW."state" <> 'REGISTERED' OR NEW."version" <> 0) THEN
    RAISE EXCEPTION 'Storage-linked ingestion must begin REGISTERED at version zero';
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD."storageOperationId" IS DISTINCT FROM NEW."storageOperationId" THEN
    RAISE EXCEPTION 'Gallery storage ingestion provenance is immutable';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM "GalleryStorageOperation" storage
    WHERE storage."tenantId" = NEW."tenantId"
      AND storage."id" = NEW."storageOperationId"
      AND storage."state" = 'VERIFIED'
      AND storage."storageReference" = NEW."storageReference"
      AND storage."observedChecksum" = NEW."checksum"
      AND storage."observedMimeType" = NEW."mimeType"
      AND storage."observedByteSize" = NEW."byteSize"
      AND storage."verificationEvidence" IS NOT NULL
      AND storage."verifiedAt" IS NOT NULL
      AND storage."declaredFilename" IS NOT DISTINCT FROM NEW."declaredFilename"
  ) THEN
    RAISE EXCEPTION 'Gallery ingestion requires matching verified storage truth';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryIngestionAttempt_storage_bridge_guard"
BEFORE INSERT OR UPDATE ON "GalleryIngestionAttempt"
FOR EACH ROW EXECUTE FUNCTION "enforce_gallery_storage_ingestion_bridge"();
