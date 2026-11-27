-- Bind an optional derivative asset to the exact tenant/master/version parent tuple.
CREATE UNIQUE INDEX "GalleryDerivative_tenantId_id_masterId_masterVersion_key"
ON "GalleryDerivative"("tenantId", "id", "masterId", "masterVersion");

ALTER TABLE "GalleryAsset"
ADD CONSTRAINT "GalleryAsset_tenantId_derivativeId_masterId_masterVersion_fkey"
FOREIGN KEY ("tenantId", "derivativeId", "masterId", "masterVersion")
REFERENCES "GalleryDerivative"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Version evidence is immutable. The one allowed update is the lifecycle
-- transition used by an atomic current-version supersession.
CREATE FUNCTION "protect_gallery_master_version_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery master versions are immutable';
  END IF;
  IF OLD."lifecycle" = 'ACTIVE'
     AND NEW."lifecycle" = 'SUPERSEDED'
     AND (to_jsonb(OLD) - 'lifecycle') = (to_jsonb(NEW) - 'lifecycle') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Gallery master versions are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryMasterVersion_immutable"
BEFORE UPDATE OR DELETE ON "GalleryMasterVersion"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_master_version_history"();