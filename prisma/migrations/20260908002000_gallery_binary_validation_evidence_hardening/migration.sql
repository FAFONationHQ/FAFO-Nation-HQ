CREATE OR REPLACE FUNCTION "protect_gallery_binary_validation"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery binary validation evidence is immutable history';
  END IF;

  IF NEW."maxByteCount" <= 0 OR NEW."maxProbeBytes" < 33
     OR NEW."maxProbeBytes" > 65536 OR NEW."timeoutMs" < 1
     OR NEW."timeoutMs" > 300000 THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation resource limits';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'PENDING' OR NEW."version" <> 0
       OR NEW."observedChecksum" IS NOT NULL OR NEW."observedByteCount" IS NOT NULL
       OR NEW."detectedFormat" IS NOT NULL OR NEW."structuralFacts" IS NOT NULL
       OR NEW."resultEvidence" IS NOT NULL OR NEW."failureCode" IS NOT NULL
       OR NEW."completedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Gallery binary validation must begin pending';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "GalleryIngestionAttempt" ingestion
      JOIN "GalleryStorageOperation" storage
        ON storage."tenantId" = ingestion."tenantId"
       AND storage."id" = ingestion."storageOperationId"
      WHERE ingestion."tenantId" = NEW."tenantId"
        AND ingestion."id" = NEW."ingestionAttemptId"
        AND storage."state" = 'VERIFIED'
        AND storage."storageReference" = ingestion."storageReference"
        AND storage."observedChecksum" = ingestion."checksum"
        AND storage."observedMimeType" = ingestion."mimeType"
        AND storage."observedByteSize" = ingestion."byteSize"
        AND storage."verificationEvidence" IS NOT NULL
        AND storage."verifiedAt" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Gallery binary validation requires verified storage-linked ingestion';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."state" <> 'PENDING' THEN
    RAISE EXCEPTION 'Terminal Gallery binary validation evidence is immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','observedChecksum','observedByteCount','detectedFormat',
              'structuralFacts','resultEvidence','failureCode','updatedAt','completedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','observedChecksum','observedByteCount','detectedFormat',
              'structuralFacts','resultEvidence','failureCode','updatedAt','completedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery binary validation request identity is immutable';
  END IF;
  IF NEW."version" <> 1 OR NEW."state" NOT IN
     ('VALID','INVALID','UNSUPPORTED','UNKNOWN','INDETERMINATE','FAILED')
     OR NEW."resultEvidence" IS NULL OR jsonb_typeof(NEW."resultEvidence") <> 'object'
     OR jsonb_typeof(NEW."resultEvidence"->'acquisition') <> 'object'
     OR COALESCE(NEW."resultEvidence"->>'validatorVersion', '') <> NEW."validatorVersion"
     OR COALESCE(NEW."resultEvidence"->>'validatedAt', '') = ''
     OR COALESCE(NEW."resultEvidence"->>'reason', '') = ''
     OR COALESCE(NEW."resultEvidence"->'acquisition'->>'evidenceReference', '') = ''
     OR COALESCE(NEW."resultEvidence"->'acquisition'->>'authorityReference', '') = ''
     OR COALESCE(NEW."resultEvidence"->'acquisition'->>'recordedAt', '') = ''
     OR NEW."completedAt" IS NULL THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."observedChecksum" IS NOT NULL
     AND NEW."observedChecksum" !~ '^[A-Za-z0-9]+:[0-9A-Fa-f]+$' THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."observedByteCount" IS NOT NULL AND NEW."observedByteCount" < 0 THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'VALID' AND (
       NEW."observedChecksum" IS NULL OR NEW."observedByteCount" IS NULL
       OR NEW."detectedFormat" <> 'PNG' OR NEW."structuralFacts" IS NULL
       OR jsonb_typeof(NEW."structuralFacts") <> 'object'
       OR NEW."structuralFacts"->>'format' <> 'PNG'
       OR NEW."structuralFacts"->>'structuralCompleteness' <> 'CONTAINER_COMPLETE'
       OR NEW."failureCode" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" IN ('INVALID','UNSUPPORTED','UNKNOWN') AND (
       NEW."observedChecksum" IS NULL OR NEW."observedByteCount" IS NULL
       OR NEW."failureCode" IS NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'UNSUPPORTED' AND (
       NEW."detectedFormat" IS NULL OR NEW."detectedFormat" = 'PNG'
       OR NEW."structuralFacts" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" = 'UNKNOWN' AND (
       NEW."detectedFormat" IS NOT NULL OR NEW."structuralFacts" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  IF NEW."state" IN ('INDETERMINATE','FAILED') AND (
       NEW."failureCode" IS NULL OR NEW."detectedFormat" IS NOT NULL
       OR NEW."structuralFacts" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid Gallery binary validation state transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
