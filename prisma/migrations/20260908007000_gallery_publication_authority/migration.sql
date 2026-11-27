CREATE TABLE "GalleryPublicationAuthority" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "assetId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryPublicationAuthority_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE TABLE "GalleryPublicationAuthorityEvent" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "authorityId" TEXT NOT NULL,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "assetId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "previousState" TEXT,
  "resultingState" TEXT NOT NULL,
  "resultingVersion" INTEGER NOT NULL,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryPublicationAuthorityEvent_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryPublicationAuthority_tenant_asset_key" ON "GalleryPublicationAuthority"("tenantId", "assetId");
CREATE UNIQUE INDEX "GalleryPublicationAuthority_asset_lineage_key" ON "GalleryPublicationAuthority"("tenantId", "assetId", "masterId", "masterVersion");
CREATE UNIQUE INDEX "GalleryPublicationAuthority_exact_identity_key" ON "GalleryPublicationAuthority"("tenantId", "id", "masterId", "masterVersion", "assetId");
CREATE INDEX "GalleryPublicationAuthority_lineage_idx" ON "GalleryPublicationAuthority"("tenantId", "masterId", "masterVersion");
CREATE INDEX "GalleryPublicationAuthority_state_idx" ON "GalleryPublicationAuthority"("tenantId", "state", "updatedAt");
CREATE UNIQUE INDEX "GalleryPublicationAuthorityEvent_tenant_operation_key" ON "GalleryPublicationAuthorityEvent"("tenantId", "operationId");
CREATE UNIQUE INDEX "GalleryPublicationAuthorityEvent_authority_version_key" ON "GalleryPublicationAuthorityEvent"("tenantId", "authorityId", "resultingVersion");
CREATE INDEX "GalleryPublicationAuthorityEvent_history_idx" ON "GalleryPublicationAuthorityEvent"("tenantId", "authorityId", "createdAt");

ALTER TABLE "GalleryPublicationAuthority" ADD CONSTRAINT "GalleryPublicationAuthority_version_fkey"
FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryPublicationAuthority" ADD CONSTRAINT "GalleryPublicationAuthority_asset_fkey"
FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion") REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "GalleryPublicationAuthorityEvent" ADD CONSTRAINT "GalleryPublicationAuthorityEvent_authority_fkey"
FOREIGN KEY ("tenantId", "authorityId", "masterId", "masterVersion", "assetId")
REFERENCES "GalleryPublicationAuthority"("tenantId", "id", "masterId", "masterVersion", "assetId")
ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_gallery_publication_authority"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery publication authority cannot be deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'NOT_PUBLISHED' OR NEW."version" <> 0 THEN
      RAISE EXCEPTION 'Gallery publication authority must default to NOT_PUBLISHED';
    END IF;
  ELSE
    IF NEW."tenantId" <> OLD."tenantId" OR NEW."id" <> OLD."id"
       OR NEW."masterId" <> OLD."masterId" OR NEW."masterVersion" <> OLD."masterVersion"
       OR NEW."assetId" <> OLD."assetId" OR NEW."createdAt" <> OLD."createdAt"
       OR NEW."version" <> OLD."version" + 1
       OR NOT ((OLD."state" = 'NOT_PUBLISHED' AND NEW."state" = 'PUBLISHED')
            OR (OLD."state" = 'PUBLISHED' AND NEW."state" = 'WITHDRAWN')) THEN
      RAISE EXCEPTION 'Gallery publication authority transition is invalid';
    END IF;
  END IF;
  IF NEW."tenantId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR NEW."id" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR NEW."assetId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR NEW."masterId" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     OR NEW."masterVersion" < 1 THEN
    RAISE EXCEPTION 'Gallery publication authority identity is invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryPublicationAuthority_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryPublicationAuthority"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_publication_authority"();

CREATE FUNCTION "protect_gallery_publication_authority_event"() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Gallery publication authority history is immutable';
  END IF;
  IF NEW."action" NOT IN ('ESTABLISH', 'PUBLISH', 'WITHDRAW')
     OR NEW."resultingState" NOT IN ('NOT_PUBLISHED', 'PUBLISHED', 'WITHDRAWN')
     OR NEW."resultingVersion" < 0
     OR jsonb_typeof(NEW."provenance") <> 'object'
     OR NOT (NEW."provenance" ? 'evidenceReference')
     OR NOT (NEW."provenance" ? 'authorityReference')
     OR NOT (NEW."provenance" ? 'recordedAt')
     OR NOT EXISTS (
       SELECT 1 FROM "GalleryPublicationAuthority" authority
       WHERE authority."tenantId" = NEW."tenantId" AND authority."id" = NEW."authorityId"
         AND authority."masterId" = NEW."masterId" AND authority."masterVersion" = NEW."masterVersion"
         AND authority."assetId" = NEW."assetId" AND authority."state" = NEW."resultingState"
         AND authority."version" = NEW."resultingVersion"
     ) THEN
    RAISE EXCEPTION 'Gallery publication authority event is invalid';
  END IF;
  IF (NEW."action" = 'ESTABLISH' AND (NEW."previousState" IS NOT NULL OR NEW."resultingState" <> 'NOT_PUBLISHED' OR NEW."resultingVersion" <> 0))
     OR (NEW."action" = 'PUBLISH' AND (NEW."previousState" <> 'NOT_PUBLISHED' OR NEW."resultingState" <> 'PUBLISHED'))
     OR (NEW."action" = 'WITHDRAW' AND (NEW."previousState" <> 'PUBLISHED' OR NEW."resultingState" <> 'WITHDRAWN')) THEN
    RAISE EXCEPTION 'Gallery publication authority event transition is invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryPublicationAuthorityEvent_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryPublicationAuthorityEvent"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_publication_authority_event"();
