-- Stable Gallery identities and evidence-bearing derivative/assets are immutable.
CREATE FUNCTION "protect_gallery_fixed_history"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Gallery identity and evidence history are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryDesign_immutable"
BEFORE UPDATE OR DELETE ON "GalleryDesign"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_fixed_history"();

CREATE TRIGGER "GalleryDerivative_immutable"
BEFORE UPDATE OR DELETE ON "GalleryDerivative"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_fixed_history"();

CREATE TRIGGER "GalleryAsset_immutable"
BEFORE UPDATE OR DELETE ON "GalleryAsset"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_fixed_history"();

-- A production master may only advance one step to a version already inserted
-- in the same transaction. Its stable identity/design/edition cannot change.
CREATE FUNCTION "protect_gallery_production_master"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery production masters are immutable history';
  END IF;
  IF (to_jsonb(OLD) - 'currentVersion') IS DISTINCT FROM
     (to_jsonb(NEW) - 'currentVersion') THEN
    RAISE EXCEPTION 'Gallery production master identity is immutable';
  END IF;
  IF NEW."currentVersion" <> OLD."currentVersion" + 1 THEN
    RAISE EXCEPTION 'Gallery current version must advance exactly once';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "GalleryMasterVersion"
    WHERE "tenantId" = NEW."tenantId"
      AND "masterId" = NEW."id"
      AND "version" = NEW."currentVersion"
  ) THEN
    RAISE EXCEPTION 'Gallery current version requires immutable history';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryProductionMaster_history_guard"
BEFORE UPDATE OR DELETE ON "GalleryProductionMaster"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_production_master"();

-- Strengthen the D guard so only declared state-machine edges can commit.
CREATE OR REPLACE FUNCTION "protect_gallery_ingestion_history"() RETURNS trigger AS $$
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
  IF NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Gallery ingestion version must advance exactly once';
  END IF;
  IF OLD."state" = 'REGISTERED' AND NEW."state" = 'PROCESSING'
     AND NEW."startedAt" IS NOT NULL
     AND NEW."completedAt" IS NULL AND NEW."failedAt" IS NULL
     AND NEW."failureCode" IS NULL AND NEW."resultingAssetId" IS NULL
     AND NEW."validation" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'PROCESSING' AND NEW."state" = 'COMPLETED'
     AND NEW."validation" IS NOT NULL AND NEW."resultingAssetId" IS NOT NULL
     AND NEW."completedAt" IS NOT NULL AND NEW."failedAt" IS NULL
     AND NEW."failureCode" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'PROCESSING' AND NEW."state" = 'FAILED'
     AND NEW."failedAt" IS NOT NULL AND NEW."failureCode" IS NOT NULL
     AND NEW."completedAt" IS NULL AND NEW."resultingAssetId" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid Gallery ingestion state transition';
END;
$$ LANGUAGE plpgsql;