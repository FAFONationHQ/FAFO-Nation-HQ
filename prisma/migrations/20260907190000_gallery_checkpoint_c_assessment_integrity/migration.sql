-- Bind every assessment to the logical asset's exact master/version tuple.
CREATE UNIQUE INDEX "GalleryAsset_tenantId_id_masterId_masterVersion_key"
ON "GalleryAsset"("tenantId", "id", "masterId", "masterVersion");

ALTER TABLE "GalleryRightsAssessment"
ADD CONSTRAINT "GalleryRightsAssessment_exact_asset_lineage_fkey"
FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "GalleryQualification"
ADD CONSTRAINT "GalleryQualification_exact_asset_lineage_fkey"
FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rights and qualification assessments are append-only historical evidence.
CREATE FUNCTION "protect_gallery_assessment_history"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Gallery assessments are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryRightsAssessment_immutable"
BEFORE UPDATE OR DELETE ON "GalleryRightsAssessment"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_assessment_history"();

CREATE TRIGGER "GalleryQualification_immutable"
BEFORE UPDATE OR DELETE ON "GalleryQualification"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_assessment_history"();