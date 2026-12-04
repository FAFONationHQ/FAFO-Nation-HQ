BEGIN;

-- Prevent aggregate or event writes between the strengthened historical audit
-- and activation of the replacement validator used by the existing triggers.
LOCK TABLE
  "GalleryPublicationAuthority",
  "GalleryPublicationAuthorityEvent",
  "GalleryCustomerPresentation",
  "GalleryCustomerPresentationEvent"
IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION "gallery_authority_provenance_is_valid"(value JSONB) RETURNS BOOLEAN AS $$
DECLARE
  recorded_at_value TEXT;
  year_value INTEGER;
  month_value INTEGER;
  day_value INTEGER;
  hour_value INTEGER;
  minute_value INTEGER;
  second_value INTEGER;
  maximum_day INTEGER;
  offset_value TEXT;
  offset_hour INTEGER;
  offset_minute INTEGER;
BEGIN
  IF value IS NULL OR jsonb_typeof(value) IS DISTINCT FROM 'object' THEN
    RETURN FALSE;
  END IF;

  IF jsonb_typeof(value -> 'evidenceReference') IS DISTINCT FROM 'string'
    OR jsonb_typeof(value -> 'authorityReference') IS DISTINCT FROM 'string'
    OR jsonb_typeof(value -> 'recordedAt') IS DISTINCT FROM 'string' THEN
    RETURN FALSE;
  END IF;

  IF (value ->> 'evidenceReference') COLLATE "C"
      !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR (value ->> 'authorityReference') COLLATE "C"
      !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z' THEN
    RETURN FALSE;
  END IF;

  recorded_at_value := value ->> 'recordedAt';
  IF recorded_at_value COLLATE "C"
      !~ '\A[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{3})?(Z|[+-][0-9]{2}:[0-9]{2})\Z' THEN
    RETURN FALSE;
  END IF;

  year_value := substring(recorded_at_value FROM 1 FOR 4)::INTEGER;
  month_value := substring(recorded_at_value FROM 6 FOR 2)::INTEGER;
  day_value := substring(recorded_at_value FROM 9 FOR 2)::INTEGER;
  hour_value := substring(recorded_at_value FROM 12 FOR 2)::INTEGER;
  minute_value := substring(recorded_at_value FROM 15 FOR 2)::INTEGER;
  second_value := substring(recorded_at_value FROM 18 FOR 2)::INTEGER;

  IF year_value < 1 OR year_value > 9999
    OR month_value < 1 OR month_value > 12
    OR hour_value < 0 OR hour_value > 23
    OR minute_value < 0 OR minute_value > 59
    OR second_value < 0 OR second_value > 59 THEN
    RETURN FALSE;
  END IF;

  maximum_day := CASE month_value
    WHEN 2 THEN CASE
      WHEN mod(year_value, 400) = 0
        OR (mod(year_value, 4) = 0 AND mod(year_value, 100) <> 0) THEN 29
      ELSE 28
    END
    WHEN 4 THEN 30
    WHEN 6 THEN 30
    WHEN 9 THEN 30
    WHEN 11 THEN 30
    ELSE 31
  END;
  IF day_value < 1 OR day_value > maximum_day THEN
    RETURN FALSE;
  END IF;

  IF right(recorded_at_value, 1) <> 'Z' THEN
    offset_value := right(recorded_at_value, 6);
    offset_hour := substring(offset_value FROM 2 FOR 2)::INTEGER;
    offset_minute := substring(offset_value FROM 5 FOR 2)::INTEGER;
    IF offset_value = '-00:00'
      OR offset_hour > 14
      OR offset_minute > 59
      OR (offset_hour = 14 AND offset_minute <> 0) THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

DO $$
DECLARE
  publication_invalid_count BIGINT;
  presentation_invalid_count BIGINT;
  publication_sample TEXT;
  presentation_sample TEXT;
BEGIN
  SELECT count(*), min(format(
    'tenantId=%s eventId=%s authorityId=%s resultingVersion=%s',
    e."tenantId", e."id", e."authorityId", e."resultingVersion"
  ))
  INTO publication_invalid_count, publication_sample
  FROM "GalleryPublicationAuthorityEvent" e
  WHERE NOT "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE;

  SELECT count(*), min(format(
    'tenantId=%s eventId=%s presentationId=%s resultingVersion=%s',
    e."tenantId", e."id", e."presentationId", e."resultingVersion"
  ))
  INTO presentation_invalid_count, presentation_sample
  FROM "GalleryCustomerPresentationEvent" e
  WHERE NOT "gallery_authority_provenance_is_valid"(e."provenance") IS TRUE;

  IF publication_invalid_count > 0 OR presentation_invalid_count > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = 'check_violation',
      MESSAGE = format(
        'RE-03 strengthened provenance audit failed: publicationInvalid=%s publicationSample=%s presentationInvalid=%s presentationSample=%s',
        publication_invalid_count,
        coalesce(publication_sample, 'none'),
        presentation_invalid_count,
        coalesce(presentation_sample, 'none')
      );
  END IF;
END;
$$;

COMMIT;
