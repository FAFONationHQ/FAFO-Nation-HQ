-- F08 Gallery Asset Authority Binding persistence and enforcement.
-- It performs no historical backfill and fabricates no authority evidence.

BEGIN;

-- Certified migration-33/34 locking pattern: prevent source-lineage writes while
-- the new authority relations, historical audit, and enforcement are installed.
LOCK TABLE
  "GalleryAsset",
  "GalleryMasterVersion"
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "GalleryAssetAuthorityBinding" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "assetId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryAssetAuthorityBinding_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE TABLE "GalleryAssetAuthorityBindingEvent" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "bindingId" TEXT NOT NULL,
  "masterId" TEXT NOT NULL,
  "masterVersion" INTEGER NOT NULL,
  "assetId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "previousState" TEXT,
  "resultingState" TEXT NOT NULL,
  "previousVersion" INTEGER,
  "resultingVersion" INTEGER NOT NULL,
  "provenance" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GalleryAssetAuthorityBindingEvent_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE UNIQUE INDEX "GalleryAssetAuthorityBinding_tenant_asset_key"
ON "GalleryAssetAuthorityBinding"("tenantId", "assetId");
CREATE UNIQUE INDEX "GalleryAssetAuthorityBinding_asset_lineage_key"
ON "GalleryAssetAuthorityBinding"("tenantId", "assetId", "masterId", "masterVersion");
CREATE UNIQUE INDEX "GalleryAssetAuthorityBinding_exact_identity_key"
ON "GalleryAssetAuthorityBinding"("tenantId", "id", "masterId", "masterVersion", "assetId");
CREATE INDEX "GalleryAssetAuthorityBinding_lineage_idx"
ON "GalleryAssetAuthorityBinding"("tenantId", "masterId", "masterVersion");
CREATE INDEX "GalleryAssetAuthorityBinding_state_idx"
ON "GalleryAssetAuthorityBinding"("tenantId", "state", "updatedAt");

CREATE UNIQUE INDEX "GalleryAssetAuthorityBindingEvent_tenant_operation_key"
ON "GalleryAssetAuthorityBindingEvent"("tenantId", "operationId");
CREATE UNIQUE INDEX "GalleryAssetAuthorityBindingEvent_binding_version_key"
ON "GalleryAssetAuthorityBindingEvent"("tenantId", "bindingId", "resultingVersion");
CREATE INDEX "GalleryAssetAuthorityBindingEvent_history_idx"
ON "GalleryAssetAuthorityBindingEvent"("tenantId", "bindingId", "createdAt");

ALTER TABLE "GalleryAssetAuthorityBinding"
ADD CONSTRAINT "GalleryAssetAuthorityBinding_version_fkey"
FOREIGN KEY ("tenantId", "masterId", "masterVersion")
REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version")
ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "GalleryAssetAuthorityBinding"
ADD CONSTRAINT "GalleryAssetAuthorityBinding_asset_fkey"
FOREIGN KEY ("tenantId", "assetId", "masterId", "masterVersion")
REFERENCES "GalleryAsset"("tenantId", "id", "masterId", "masterVersion")
ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "GalleryAssetAuthorityBindingEvent"
ADD CONSTRAINT "GalleryAssetAuthorityBindingEvent_binding_fkey"
FOREIGN KEY ("tenantId", "bindingId", "masterId", "masterVersion", "assetId")
REFERENCES "GalleryAssetAuthorityBinding"("tenantId", "id", "masterId", "masterVersion", "assetId")
ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_gallery_asset_authority_binding"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery asset authority binding cannot be deleted';
  END IF;

  IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."masterId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."assetId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."masterVersion" < 1 THEN
    RAISE EXCEPTION 'Gallery asset authority binding identity or lineage is invalid';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'ACTIVE' OR NEW."version" <> 0 THEN
      RAISE EXCEPTION 'Gallery asset authority binding must begin ACTIVE at version zero';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
    OR NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."masterId" IS DISTINCT FROM OLD."masterId"
    OR NEW."masterVersion" IS DISTINCT FROM OLD."masterVersion"
    OR NEW."assetId" IS DISTINCT FROM OLD."assetId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Gallery asset authority binding identity, lineage, or version is invalid';
  END IF;

  IF NOT (
    (OLD."state" = 'ACTIVE' AND NEW."state" = 'INVALIDATED')
    OR (OLD."state" = 'INVALIDATED' AND NEW."state" = 'ACTIVE')
    OR (OLD."state" = 'ACTIVE' AND NEW."state" = 'SUPERSEDED')
    OR (OLD."state" = 'INVALIDATED' AND NEW."state" = 'SUPERSEDED')
  ) THEN
    RAISE EXCEPTION 'Gallery asset authority binding transition is invalid';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "protect_gallery_asset_authority_binding_event"() RETURNS trigger AS $$
DECLARE
  binding_row "GalleryAssetAuthorityBinding"%ROWTYPE;
  prior_event "GalleryAssetAuthorityBindingEvent"%ROWTYPE;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Gallery asset authority binding event history is immutable';
  END IF;

  IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."bindingId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."masterId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."assetId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."operationId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."requestFingerprint" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."subjectId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."masterVersion" < 1
    OR NEW."resultingVersion" < 0 THEN
    RAISE EXCEPTION 'Gallery asset authority binding event identity or lineage is invalid';
  END IF;

  IF NOT "gallery_authority_provenance_is_valid"(NEW."provenance") IS TRUE THEN
    RAISE EXCEPTION 'Gallery asset authority binding event provenance is invalid';
  END IF;

  SELECT * INTO binding_row
  FROM "GalleryAssetAuthorityBinding" binding
  WHERE binding."tenantId" = NEW."tenantId"
    AND binding."id" = NEW."bindingId";

  IF binding_row."id" IS NULL
    OR NEW."masterId" IS DISTINCT FROM binding_row."masterId"
    OR NEW."masterVersion" IS DISTINCT FROM binding_row."masterVersion"
    OR NEW."assetId" IS DISTINCT FROM binding_row."assetId"
    OR NEW."resultingState" IS DISTINCT FROM binding_row."state"
    OR NEW."resultingVersion" IS DISTINCT FROM binding_row."version" THEN
    RAISE EXCEPTION 'Gallery asset authority binding event does not match its aggregate';
  END IF;

  IF NEW."resultingVersion" = 0 THEN
    IF NEW."action" <> 'ESTABLISH'
      OR NEW."previousState" IS NOT NULL
      OR NEW."previousVersion" IS NOT NULL
      OR NEW."resultingState" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Gallery asset authority binding establishment event is invalid';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."previousVersion" IS NULL
    OR NEW."resultingVersion" <> NEW."previousVersion" + 1 THEN
    RAISE EXCEPTION 'Gallery asset authority binding event version sequence is invalid';
  END IF;

  SELECT * INTO prior_event
  FROM "GalleryAssetAuthorityBindingEvent" event
  WHERE event."tenantId" = NEW."tenantId"
    AND event."bindingId" = NEW."bindingId"
    AND event."resultingVersion" = NEW."previousVersion";

  IF prior_event."id" IS NULL
    OR NEW."previousState" IS DISTINCT FROM prior_event."resultingState"
    OR NEW."previousVersion" IS DISTINCT FROM prior_event."resultingVersion"
    OR NEW."masterId" IS DISTINCT FROM prior_event."masterId"
    OR NEW."masterVersion" IS DISTINCT FROM prior_event."masterVersion"
    OR NEW."assetId" IS DISTINCT FROM prior_event."assetId" THEN
    RAISE EXCEPTION 'Gallery asset authority binding event history correspondence is invalid';
  END IF;

  IF NOT (
    (NEW."action" = 'INVALIDATE'
      AND NEW."previousState" = 'ACTIVE'
      AND NEW."resultingState" = 'INVALIDATED')
    OR (NEW."action" = 'REACTIVATE'
      AND NEW."previousState" = 'INVALIDATED'
      AND NEW."resultingState" = 'ACTIVE')
    OR (NEW."action" = 'SUPERSEDE'
      AND NEW."previousState" = 'ACTIVE'
      AND NEW."resultingState" = 'SUPERSEDED')
    OR (NEW."action" = 'SUPERSEDE'
      AND NEW."previousState" = 'INVALIDATED'
      AND NEW."resultingState" = 'SUPERSEDED')
  ) THEN
    RAISE EXCEPTION 'Gallery asset authority binding event transition is invalid';
  END IF;

  IF NEW."action" = 'REACTIVATE' THEN
    IF NOT "gallery_authority_provenance_is_valid"(prior_event."provenance") IS TRUE THEN
      RAISE EXCEPTION 'Gallery asset authority binding prior provenance is invalid';
    END IF;
    IF NEW."provenance" ->> 'evidenceReference'
        IS NOT DISTINCT FROM prior_event."provenance" ->> 'evidenceReference'
      OR NOT ((NEW."provenance" ->> 'recordedAt')::timestamptz
        > (prior_event."provenance" ->> 'recordedAt')::timestamptz) THEN
      RAISE EXCEPTION 'Gallery asset authority binding reactivation evidence is not fresh';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF EXISTS (
    WITH sequenced AS (
      SELECT event.*,
        lag(event."resultingVersion") OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS prior_resulting_version,
        lag(event."resultingState") OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS prior_resulting_state,
        lag(event."provenance" ->> 'evidenceReference') OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS prior_evidence_reference,
        lag(event."provenance" ->> 'recordedAt') OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS prior_recorded_at,
        lag(event."provenance") OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS prior_provenance,
        row_number() OVER (
          PARTITION BY event."tenantId", event."bindingId"
          ORDER BY event."resultingVersion", event."id"
        ) AS authority_event_ordinal
      FROM "GalleryAssetAuthorityBindingEvent" event
    ), initial AS (
      SELECT DISTINCT ON (event."tenantId", event."bindingId")
        event."tenantId",
        event."bindingId",
        event."id" AS initial_event_id,
        event."action" AS initial_action,
        event."previousState" AS initial_previous_state,
        event."previousVersion" AS initial_previous_version,
        event."resultingState" AS initial_resulting_state,
        event."resultingVersion" AS initial_resulting_version
      FROM "GalleryAssetAuthorityBindingEvent" event
      ORDER BY event."tenantId", event."bindingId", event."resultingVersion", event."id"
    ), terminal AS (
      SELECT DISTINCT ON (event."tenantId", event."bindingId")
        event."tenantId",
        event."bindingId",
        event."id" AS terminal_event_id,
        event."masterId" AS terminal_master_id,
        event."masterVersion" AS terminal_master_version,
        event."assetId" AS terminal_asset_id,
        event."resultingState" AS terminal_resulting_state,
        event."resultingVersion" AS terminal_resulting_version
      FROM "GalleryAssetAuthorityBindingEvent" event
      ORDER BY event."tenantId", event."bindingId", event."resultingVersion" DESC, event."id" DESC
    ), event_ranges AS (
      SELECT event."tenantId", event."bindingId",
        count(*) AS authority_event_count,
        min(event."resultingVersion") AS minimum_resulting_version,
        max(event."resultingVersion") AS maximum_resulting_version,
        count(DISTINCT event."resultingVersion") AS distinct_resulting_version_count
      FROM "GalleryAssetAuthorityBindingEvent" event
      GROUP BY event."tenantId", event."bindingId"
    ), audited_events AS (
      SELECT event.*,
        binding."id" AS matched_binding_id,
        binding."masterId" AS aggregate_master_id,
        binding."masterVersion" AS aggregate_master_version,
        binding."assetId" AS aggregate_asset_id
      FROM sequenced event
      LEFT JOIN "GalleryAssetAuthorityBinding" binding
        ON binding."tenantId" = event."tenantId"
       AND binding."id" = event."bindingId"
    )
    SELECT 1
    FROM "GalleryAssetAuthorityBinding" binding
    LEFT JOIN initial
      ON initial."tenantId" = binding."tenantId"
     AND initial."bindingId" = binding."id"
    LEFT JOIN terminal
      ON terminal."tenantId" = binding."tenantId"
     AND terminal."bindingId" = binding."id"
    LEFT JOIN event_ranges
      ON event_ranges."tenantId" = binding."tenantId"
     AND event_ranges."bindingId" = binding."id"
    WHERE initial.initial_event_id IS NULL
      OR initial.initial_action IS DISTINCT FROM 'ESTABLISH'
      OR initial.initial_previous_state IS NOT NULL
      OR initial.initial_previous_version IS NOT NULL
      OR initial.initial_resulting_state IS DISTINCT FROM 'ACTIVE'
      OR initial.initial_resulting_version IS DISTINCT FROM 0
      OR event_ranges.authority_event_count IS DISTINCT FROM binding."version" + 1
      OR event_ranges.minimum_resulting_version IS DISTINCT FROM 0
      OR event_ranges.maximum_resulting_version IS DISTINCT FROM binding."version"
      OR event_ranges.distinct_resulting_version_count
        IS DISTINCT FROM event_ranges.authority_event_count
      OR terminal.terminal_event_id IS NULL
      OR terminal.terminal_master_id IS DISTINCT FROM binding."masterId"
      OR terminal.terminal_master_version IS DISTINCT FROM binding."masterVersion"
      OR terminal.terminal_asset_id IS DISTINCT FROM binding."assetId"
      OR terminal.terminal_resulting_state IS DISTINCT FROM binding."state"
      OR terminal.terminal_resulting_version IS DISTINCT FROM binding."version"
    UNION ALL
    SELECT 1
    FROM audited_events event
    WHERE event.matched_binding_id IS NULL
      OR event."masterId" IS DISTINCT FROM event.aggregate_master_id
      OR event."masterVersion" IS DISTINCT FROM event.aggregate_master_version
      OR event."assetId" IS DISTINCT FROM event.aggregate_asset_id
      OR NOT "gallery_authority_provenance_is_valid"(event."provenance") IS TRUE
      OR CASE
        WHEN event.authority_event_ordinal = 1 THEN NOT (
          event."resultingVersion" = 0
          AND event."action" = 'ESTABLISH'
          AND event."previousState" IS NULL
          AND event."previousVersion" IS NULL
          AND event."resultingState" = 'ACTIVE'
          AND event.prior_resulting_version IS NULL
          AND event.prior_resulting_state IS NULL
        )
        ELSE NOT (
          event.prior_resulting_version IS NOT NULL
          AND event."previousVersion" IS NOT DISTINCT FROM event.prior_resulting_version
          AND event."resultingVersion" = event."previousVersion" + 1
          AND event."resultingVersion" = event.authority_event_ordinal - 1
          AND event."previousState" IS NOT DISTINCT FROM event.prior_resulting_state
          AND event.prior_resulting_state IS DISTINCT FROM 'SUPERSEDED'
          AND (
            (event."action" = 'INVALIDATE'
              AND event."previousState" = 'ACTIVE'
              AND event."resultingState" = 'INVALIDATED')
            OR (event."action" = 'REACTIVATE'
              AND event."previousState" = 'INVALIDATED'
              AND event."resultingState" = 'ACTIVE')
            OR (event."action" = 'SUPERSEDE'
              AND event."previousState" IN ('ACTIVE', 'INVALIDATED')
              AND event."resultingState" = 'SUPERSEDED')
          )
        )
      END IS NOT FALSE
      OR CASE WHEN event."action" = 'REACTIVATE' THEN
        CASE WHEN "gallery_authority_provenance_is_valid"(event."provenance") IS TRUE
          AND "gallery_authority_provenance_is_valid"(event.prior_provenance) IS TRUE
        THEN NOT (
          event."provenance" ->> 'evidenceReference'
            IS DISTINCT FROM event.prior_evidence_reference
          AND (event."provenance" ->> 'recordedAt')::timestamptz
            > event.prior_recorded_at::timestamptz
        ) ELSE TRUE END
      ELSE FALSE END
    UNION ALL
    SELECT 1
    FROM "GalleryAssetAuthorityBindingEvent" event
    GROUP BY event."tenantId", event."bindingId", event."resultingVersion"
    HAVING count(*) <> 1
    UNION ALL
    SELECT 1
    FROM "GalleryAssetAuthorityBindingEvent" event
    GROUP BY event."tenantId", event."operationId"
    HAVING count(*) <> 1
  ) THEN
    RAISE EXCEPTION 'Gallery asset authority binding history integrity audit failed';
  END IF;
END;
$$;

CREATE FUNCTION "enforce_gallery_asset_authority_binding_event_completeness"()
RETURNS trigger AS $$
DECLARE
  expected_action TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_action := 'ESTABLISH';
  ELSIF OLD."state" = 'ACTIVE' AND NEW."state" = 'INVALIDATED' THEN
    expected_action := 'INVALIDATE';
  ELSIF OLD."state" = 'INVALIDATED' AND NEW."state" = 'ACTIVE' THEN
    expected_action := 'REACTIVATE';
  ELSIF OLD."state" IN ('ACTIVE', 'INVALIDATED')
      AND NEW."state" = 'SUPERSEDED' THEN
    expected_action := 'SUPERSEDE';
  ELSE
    RAISE EXCEPTION 'Gallery asset authority binding completeness transition is invalid';
  END IF;

  IF (
    SELECT count(*)
    FROM "GalleryAssetAuthorityBindingEvent" event
    WHERE event."tenantId" = NEW."tenantId"
      AND event."bindingId" = NEW."id"
      AND event."masterId" = NEW."masterId"
      AND event."masterVersion" = NEW."masterVersion"
      AND event."assetId" = NEW."assetId"
      AND event."action" = expected_action
      AND event."previousState" IS NOT DISTINCT FROM
        CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."state" END
      AND event."resultingState" = NEW."state"
      AND event."previousVersion" IS NOT DISTINCT FROM
        CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."version" END
      AND event."resultingVersion" = NEW."version"
      AND NEW."version" =
        CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD."version" + 1 END
      AND "gallery_authority_provenance_is_valid"(event."provenance") IS TRUE
  ) <> 1 THEN
    RAISE EXCEPTION 'Gallery asset authority binding transition requires exactly one immutable event';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "GalleryAssetAuthorityBinding_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryAssetAuthorityBinding"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_asset_authority_binding"();

CREATE TRIGGER "GalleryAssetAuthorityBindingEvent_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "GalleryAssetAuthorityBindingEvent"
FOR EACH ROW EXECUTE FUNCTION "protect_gallery_asset_authority_binding_event"();

CREATE CONSTRAINT TRIGGER "GalleryAssetAuthorityBinding_event_completeness_guard"
AFTER INSERT OR UPDATE ON "GalleryAssetAuthorityBinding"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_gallery_asset_authority_binding_event_completeness"();

COMMIT;
