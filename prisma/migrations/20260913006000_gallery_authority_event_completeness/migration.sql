BEGIN;

LOCK TABLE
  "GalleryPublicationAuthority",
  "GalleryPublicationAuthorityEvent",
  "GalleryCustomerPresentation",
  "GalleryCustomerPresentationEvent"
IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION "gallery_authority_provenance_is_valid"(value JSONB) RETURNS BOOLEAN AS $$
BEGIN
  RETURN jsonb_typeof(value) = 'object'
    AND jsonb_typeof(value -> 'evidenceReference') = 'string'
    AND jsonb_typeof(value -> 'authorityReference') = 'string'
    AND jsonb_typeof(value -> 'recordedAt') = 'string'
    AND value ->> 'evidenceReference' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND value ->> 'authorityReference' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND pg_input_is_valid(value ->> 'recordedAt', 'timestamp with time zone');
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE FUNCTION "gallery_customer_presentation_metadata"(
  title_value TEXT,
  short_label_value TEXT,
  caption_value TEXT,
  accessibility_kind_value TEXT,
  alt_text_value TEXT,
  role_value TEXT,
  group_key_value TEXT,
  display_order_value INTEGER,
  locale_value TEXT
) RETURNS JSONB AS $$
BEGIN
  RETURN jsonb_strip_nulls(jsonb_build_object(
    'title', title_value,
    'shortLabel', short_label_value,
    'caption', caption_value,
    'accessibilityKind', accessibility_kind_value,
    'altText', alt_text_value,
    'role', role_value,
    'groupKey', group_key_value,
    'displayOrder', display_order_value,
    'locale', locale_value
  ));
END;
$$ LANGUAGE plpgsql IMMUTABLE;

DO $$
BEGIN
  IF EXISTS (
    WITH sequenced AS (
      SELECT e.*,
        lag(e."resultingVersion") OVER (
          PARTITION BY e."tenantId", e."authorityId"
          ORDER BY e."resultingVersion", e."id"
        ) AS prior_version,
        lag(e."resultingState") OVER (
          PARTITION BY e."tenantId", e."authorityId"
          ORDER BY e."resultingVersion", e."id"
        ) AS prior_state
      FROM "GalleryPublicationAuthorityEvent" e
    ), terminal AS (
      SELECT DISTINCT ON (e."tenantId", e."authorityId") e.*
      FROM "GalleryPublicationAuthorityEvent" e
      ORDER BY e."tenantId", e."authorityId", e."resultingVersion" DESC, e."id" DESC
    )
    SELECT 1
    FROM "GalleryPublicationAuthority" a
    LEFT JOIN terminal t
      ON t."tenantId" = a."tenantId" AND t."authorityId" = a."id"
    WHERE t."id" IS NULL
      OR t."resultingState" IS DISTINCT FROM a."state"
      OR t."resultingVersion" IS DISTINCT FROM a."version"
      OR t."masterId" IS DISTINCT FROM a."masterId"
      OR t."masterVersion" IS DISTINCT FROM a."masterVersion"
      OR t."assetId" IS DISTINCT FROM a."assetId"
    UNION ALL
    SELECT 1
    FROM sequenced e
    LEFT JOIN "GalleryPublicationAuthority" a
      ON a."tenantId" = e."tenantId" AND a."id" = e."authorityId"
    WHERE a."id" IS NULL
      OR e."masterId" IS DISTINCT FROM a."masterId"
      OR e."masterVersion" IS DISTINCT FROM a."masterVersion"
      OR e."assetId" IS DISTINCT FROM a."assetId"
      OR CASE
        WHEN e."resultingVersion" = 0 THEN NOT (
          e."action" = 'ESTABLISH'
          AND e."previousState" IS NULL
          AND e."resultingState" = 'NOT_PUBLISHED'
          AND e.prior_version IS NULL
          AND e.prior_state IS NULL
        )
        ELSE NOT (
          e.prior_version IS NOT NULL
          AND e."resultingVersion" = e.prior_version + 1
          AND e."previousState" IS NOT DISTINCT FROM e.prior_state
          AND (
            (e."action" = 'PUBLISH' AND e."previousState" = 'NOT_PUBLISHED' AND e."resultingState" = 'PUBLISHED')
            OR (e."action" = 'WITHDRAW' AND e."previousState" = 'PUBLISHED' AND e."resultingState" = 'WITHDRAWN')
          )
        )
      END IS NOT FALSE
      OR NOT "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE
    UNION ALL
    SELECT 1
    FROM "GalleryPublicationAuthorityEvent" e
    GROUP BY e."tenantId", e."authorityId", e."resultingVersion"
    HAVING count(*) <> 1
    UNION ALL
    SELECT 1
    FROM "GalleryPublicationAuthorityEvent" e
    GROUP BY e."tenantId", e."operationId"
    HAVING count(*) <> 1
  ) THEN
    RAISE EXCEPTION 'RE-03 publication authority history integrity audit failed';
  END IF;

  IF EXISTS (
    WITH sequenced AS (
      SELECT e.*,
        lag(e."resultingVersion") OVER (
          PARTITION BY e."tenantId", e."presentationId"
          ORDER BY e."resultingVersion", e."id"
        ) AS prior_version,
        lag(e."resultingState") OVER (
          PARTITION BY e."tenantId", e."presentationId"
          ORDER BY e."resultingVersion", e."id"
        ) AS prior_state
      FROM "GalleryCustomerPresentationEvent" e
    ), terminal AS (
      SELECT DISTINCT ON (e."tenantId", e."presentationId") e.*
      FROM "GalleryCustomerPresentationEvent" e
      ORDER BY e."tenantId", e."presentationId", e."resultingVersion" DESC, e."id" DESC
    )
    SELECT 1
    FROM "GalleryCustomerPresentation" p
    LEFT JOIN terminal t
      ON t."tenantId" = p."tenantId" AND t."presentationId" = p."id"
    WHERE t."id" IS NULL
      OR t."resultingState" IS DISTINCT FROM p."state"
      OR t."resultingVersion" IS DISTINCT FROM p."version"
      OR t."masterId" IS DISTINCT FROM p."masterId"
      OR t."masterVersion" IS DISTINCT FROM p."masterVersion"
      OR t."assetId" IS DISTINCT FROM p."assetId"
      OR t."metadataSnapshot" IS DISTINCT FROM "gallery_customer_presentation_metadata"(
        p."title", p."shortLabel", p."caption", p."accessibilityKind", p."altText",
        p."role", p."groupKey", p."displayOrder", p."locale"
      )
    UNION ALL
    SELECT 1
    FROM sequenced e
    LEFT JOIN "GalleryCustomerPresentation" p
      ON p."tenantId" = e."tenantId" AND p."id" = e."presentationId"
    WHERE p."id" IS NULL
      OR e."masterId" IS DISTINCT FROM p."masterId"
      OR e."masterVersion" IS DISTINCT FROM p."masterVersion"
      OR e."assetId" IS DISTINCT FROM p."assetId"
      OR CASE
        WHEN e."resultingVersion" = 0 THEN NOT (
          e."action" = 'ESTABLISH'
          AND e."previousState" IS NULL
          AND e."previousVersion" IS NULL
          AND e."resultingState" = 'DRAFT'
          AND e.prior_version IS NULL
          AND e.prior_state IS NULL
        )
        ELSE NOT (
          e.prior_version IS NOT NULL
          AND e."previousVersion" IS NOT DISTINCT FROM e.prior_version
          AND e."resultingVersion" = e."previousVersion" + 1
          AND e."previousState" IS NOT DISTINCT FROM e.prior_state
          AND (
            (e."action" = 'UPDATE_METADATA' AND e."previousState" = e."resultingState" AND e."previousState" IN ('DRAFT', 'READY'))
            OR (e."action" = 'MARK_READY' AND e."previousState" = 'DRAFT' AND e."resultingState" = 'READY')
            OR (e."action" = 'RETIRE' AND e."previousState" = 'READY' AND e."resultingState" = 'RETIRED')
          )
        )
      END IS NOT FALSE
      OR NOT "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE
    UNION ALL
    SELECT 1
    FROM "GalleryCustomerPresentationEvent" e
    GROUP BY e."tenantId", e."presentationId", e."resultingVersion"
    HAVING count(*) <> 1
    UNION ALL
    SELECT 1
    FROM "GalleryCustomerPresentationEvent" e
    GROUP BY e."tenantId", e."operationId"
    HAVING count(*) <> 1
  ) THEN
    RAISE EXCEPTION 'RE-03 customer presentation history integrity audit failed';
  END IF;
END;
$$;

CREATE FUNCTION "enforce_gallery_publication_authority_event_completeness"() RETURNS trigger AS $$
DECLARE
  expected_action TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_action := 'ESTABLISH';
  ELSIF OLD."state" = 'NOT_PUBLISHED' AND NEW."state" = 'PUBLISHED' THEN
    expected_action := 'PUBLISH';
  ELSIF OLD."state" = 'PUBLISHED' AND NEW."state" = 'WITHDRAWN' THEN
    expected_action := 'WITHDRAW';
  ELSE
    RAISE EXCEPTION 'Gallery publication authority completeness transition is invalid';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM "GalleryPublicationAuthorityEvent" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."authorityId" = NEW."id"
      AND e."masterId" = NEW."masterId"
      AND e."masterVersion" = NEW."masterVersion"
      AND e."assetId" = NEW."assetId"
      AND e."action" = expected_action
      AND e."previousState" IS NOT DISTINCT FROM CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."state" END
      AND e."resultingState" = NEW."state"
      AND e."resultingVersion" = NEW."version"
      AND NEW."version" = CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD."version" + 1 END
      AND "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE
  ) THEN
    RAISE EXCEPTION 'Gallery publication authority transition requires an exact immutable event';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "GalleryPublicationAuthority_event_completeness_guard"
AFTER INSERT OR UPDATE ON "GalleryPublicationAuthority"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_gallery_publication_authority_event_completeness"();

CREATE FUNCTION "enforce_gallery_customer_presentation_event_completeness"() RETURNS trigger AS $$
DECLARE
  expected_action TEXT;
  expected_metadata JSONB;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_action := 'ESTABLISH';
  ELSIF OLD."state" = 'DRAFT' AND NEW."state" = 'READY' THEN
    expected_action := 'MARK_READY';
  ELSIF OLD."state" = 'READY' AND NEW."state" = 'RETIRED' THEN
    expected_action := 'RETIRE';
  ELSIF OLD."state" = NEW."state" AND NEW."state" IN ('DRAFT', 'READY') THEN
    expected_action := 'UPDATE_METADATA';
  ELSE
    RAISE EXCEPTION 'Gallery customer presentation completeness transition is invalid';
  END IF;

  expected_metadata := "gallery_customer_presentation_metadata"(
    NEW."title", NEW."shortLabel", NEW."caption", NEW."accessibilityKind", NEW."altText",
    NEW."role", NEW."groupKey", NEW."displayOrder", NEW."locale"
  );

  IF NOT EXISTS (
    SELECT 1
    FROM "GalleryCustomerPresentationEvent" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."presentationId" = NEW."id"
      AND e."masterId" = NEW."masterId"
      AND e."masterVersion" = NEW."masterVersion"
      AND e."assetId" = NEW."assetId"
      AND e."action" = expected_action
      AND e."previousState" IS NOT DISTINCT FROM CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."state" END
      AND e."resultingState" = NEW."state"
      AND e."previousVersion" IS NOT DISTINCT FROM CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."version" END
      AND e."resultingVersion" = NEW."version"
      AND NEW."version" = CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD."version" + 1 END
      AND e."metadataSnapshot" = expected_metadata
      AND "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE
  ) THEN
    RAISE EXCEPTION 'Gallery customer presentation transition requires an exact immutable event';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "GalleryCustomerPresentation_event_completeness_guard"
AFTER INSERT OR UPDATE ON "GalleryCustomerPresentation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_gallery_customer_presentation_event_completeness"();

COMMIT;
