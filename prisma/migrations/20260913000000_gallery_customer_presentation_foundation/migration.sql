CREATE TABLE "GalleryCustomerPresentation" (
  "tenantId" TEXT NOT NULL, "id" TEXT NOT NULL, "mediaId" TEXT NOT NULL,
  "masterId" TEXT NOT NULL, "masterVersion" INTEGER NOT NULL, "assetId" TEXT NOT NULL,
  "state" TEXT NOT NULL, "version" INTEGER NOT NULL, "title" TEXT NOT NULL,
  "shortLabel" TEXT, "caption" TEXT, "accessibilityKind" TEXT NOT NULL, "altText" TEXT,
  "role" TEXT NOT NULL, "groupKey" TEXT, "displayOrder" INTEGER NOT NULL, "locale" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryCustomerPresentation_pkey" PRIMARY KEY ("tenantId", "id")
);
CREATE TABLE "GalleryCustomerPresentationEvent" (
  "tenantId" TEXT NOT NULL, "id" TEXT NOT NULL, "presentationId" TEXT NOT NULL,
  "masterId" TEXT NOT NULL, "masterVersion" INTEGER NOT NULL, "assetId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL, "requestFingerprint" TEXT NOT NULL, "subjectId" TEXT NOT NULL,
  "action" TEXT NOT NULL, "previousState" TEXT, "resultingState" TEXT NOT NULL,
  "previousVersion" INTEGER, "resultingVersion" INTEGER NOT NULL,
  "metadataSnapshot" JSONB NOT NULL, "provenance" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryCustomerPresentationEvent_pkey" PRIMARY KEY ("tenantId", "id")
);
CREATE UNIQUE INDEX "GalleryCustomerPresentation_tenant_media_key" ON "GalleryCustomerPresentation"("tenantId", "mediaId");
CREATE UNIQUE INDEX "GalleryCustomerPresentation_tenant_asset_key" ON "GalleryCustomerPresentation"("tenantId", "assetId");
CREATE UNIQUE INDEX "GalleryCustomerPresentation_asset_lineage_key" ON "GalleryCustomerPresentation"("tenantId", "assetId", "masterId", "masterVersion");
CREATE UNIQUE INDEX "GalleryCustomerPresentation_exact_identity_key" ON "GalleryCustomerPresentation"("tenantId", "id", "masterId", "masterVersion", "assetId");
CREATE INDEX "GalleryCustomerPresentation_lineage_idx" ON "GalleryCustomerPresentation"("tenantId", "masterId", "masterVersion");
CREATE INDEX "GalleryCustomerPresentation_listing_idx" ON "GalleryCustomerPresentation"("tenantId", "state", "locale", "displayOrder");
CREATE UNIQUE INDEX "GalleryCustomerPresentationEvent_tenant_operation_key" ON "GalleryCustomerPresentationEvent"("tenantId", "operationId");
CREATE UNIQUE INDEX "GalleryCustomerPresentationEvent_presentation_version_key" ON "GalleryCustomerPresentationEvent"("tenantId", "presentationId", "resultingVersion");
CREATE INDEX "GalleryCustomerPresentationEvent_history_idx" ON "GalleryCustomerPresentationEvent"("tenantId", "presentationId", "createdAt");
ALTER TABLE "GalleryCustomerPresentation" ADD CONSTRAINT "GalleryCustomerPresentation_version_fkey" FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryCustomerPresentation" ADD CONSTRAINT "GalleryCustomerPresentation_asset_fkey" FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion") REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryCustomerPresentationEvent" ADD CONSTRAINT "GalleryCustomerPresentationEvent_presentation_fkey" FOREIGN KEY ("tenantId", "presentationId", "masterId", "masterVersion", "assetId") REFERENCES "GalleryCustomerPresentation"("tenantId", "id", "masterId", "masterVersion", "assetId") ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE FUNCTION "protect_gallery_customer_presentation"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Gallery customer presentation cannot be deleted'; END IF;
  IF NEW."tenantId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR NEW."id" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR NEW."mediaId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR NEW."masterId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR NEW."assetId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' OR NEW."masterVersion" < 1 OR NEW."title" <> btrim(NEW."title") OR length(NEW."title") NOT BETWEEN 1 AND 200 OR NEW."shortLabel" IS NOT NULL AND (NEW."shortLabel" <> btrim(NEW."shortLabel") OR length(NEW."shortLabel") NOT BETWEEN 1 AND 100) OR NEW."caption" IS NOT NULL AND (NEW."caption" <> btrim(NEW."caption") OR length(NEW."caption") NOT BETWEEN 1 AND 1000) OR NEW."groupKey" IS NOT NULL AND (NEW."groupKey" <> btrim(NEW."groupKey") OR length(NEW."groupKey") NOT BETWEEN 1 AND 128) OR NEW."locale" <> btrim(NEW."locale") OR length(NEW."locale") NOT BETWEEN 1 AND 35 OR NEW."displayOrder" < 0 OR NEW."role" NOT IN ('PRIMARY', 'DETAIL', 'ALTERNATE') OR NEW."accessibilityKind" NOT IN ('INFORMATIVE', 'DECORATIVE') OR (NEW."accessibilityKind" = 'INFORMATIVE' AND (NEW."altText" IS NULL OR NEW."altText" <> btrim(NEW."altText") OR length(NEW."altText") NOT BETWEEN 1 AND 500)) OR (NEW."accessibilityKind" = 'DECORATIVE' AND NEW."altText" IS NOT NULL) THEN RAISE EXCEPTION 'Gallery customer presentation data is invalid'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'DRAFT' OR NEW."version" <> 0 THEN RAISE EXCEPTION 'Gallery customer presentation must begin as DRAFT version zero'; END IF;
  ELSE
    IF NEW."tenantId" <> OLD."tenantId" OR NEW."id" <> OLD."id" OR NEW."mediaId" <> OLD."mediaId" OR NEW."masterId" <> OLD."masterId" OR NEW."masterVersion" <> OLD."masterVersion" OR NEW."assetId" <> OLD."assetId" OR NEW."createdAt" <> OLD."createdAt" OR NEW."version" <> OLD."version" + 1 OR NOT ((OLD."state" = 'DRAFT' AND NEW."state" IN ('DRAFT', 'READY')) OR (OLD."state" = 'READY' AND NEW."state" IN ('READY', 'RETIRED'))) THEN RAISE EXCEPTION 'Gallery customer presentation transition is invalid'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "GalleryCustomerPresentation_guard" BEFORE INSERT OR UPDATE OR DELETE ON "GalleryCustomerPresentation" FOR EACH ROW EXECUTE FUNCTION "protect_gallery_customer_presentation"();
CREATE FUNCTION "protect_gallery_customer_presentation_event"() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN RAISE EXCEPTION 'Gallery customer presentation history is immutable'; END IF;
  IF NEW."action" NOT IN ('ESTABLISH', 'UPDATE_METADATA', 'MARK_READY', 'RETIRE') OR NEW."resultingState" NOT IN ('DRAFT', 'READY', 'RETIRED') OR NEW."resultingVersion" < 0 OR jsonb_typeof(NEW."metadataSnapshot") <> 'object' OR jsonb_typeof(NEW."provenance") <> 'object' OR NOT (NEW."provenance" ? 'evidenceReference') OR NOT (NEW."provenance" ? 'authorityReference') OR NOT (NEW."provenance" ? 'recordedAt') OR NOT EXISTS (SELECT 1 FROM "GalleryCustomerPresentation" presentation WHERE presentation."tenantId" = NEW."tenantId" AND presentation."id" = NEW."presentationId" AND presentation."masterId" = NEW."masterId" AND presentation."masterVersion" = NEW."masterVersion" AND presentation."assetId" = NEW."assetId" AND presentation."state" = NEW."resultingState" AND presentation."version" = NEW."resultingVersion") THEN RAISE EXCEPTION 'Gallery customer presentation event is invalid'; END IF;
  IF (NEW."action" = 'ESTABLISH' AND (NEW."previousState" IS NOT NULL OR NEW."previousVersion" IS NOT NULL OR NEW."resultingState" <> 'DRAFT' OR NEW."resultingVersion" <> 0)) OR (NEW."action" = 'UPDATE_METADATA' AND (NEW."previousState" <> NEW."resultingState" OR NEW."previousState" = 'RETIRED' OR NEW."previousVersion" IS NULL OR NEW."resultingVersion" <> NEW."previousVersion" + 1)) OR (NEW."action" = 'MARK_READY' AND (NEW."previousState" <> 'DRAFT' OR NEW."resultingState" <> 'READY' OR NEW."previousVersion" IS NULL OR NEW."resultingVersion" <> NEW."previousVersion" + 1)) OR (NEW."action" = 'RETIRE' AND (NEW."previousState" <> 'READY' OR NEW."resultingState" <> 'RETIRED' OR NEW."previousVersion" IS NULL OR NEW."resultingVersion" <> NEW."previousVersion" + 1)) THEN RAISE EXCEPTION 'Gallery customer presentation event transition is invalid'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "GalleryCustomerPresentationEvent_history_guard" BEFORE INSERT OR UPDATE OR DELETE ON "GalleryCustomerPresentationEvent" FOR EACH ROW EXECUTE FUNCTION "protect_gallery_customer_presentation_event"();