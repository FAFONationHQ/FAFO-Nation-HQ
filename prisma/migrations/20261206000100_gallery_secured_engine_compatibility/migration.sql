-- ISDA secured Gallery engine compatibility.
-- Preserve historical execution identities and existing integrity enforcement.
-- Add only the explicitly identified secured Sharp/libvips combination.

CREATE OR REPLACE FUNCTION "protect_gallery_transformation_execution"() RETURNS trigger AS $$
DECLARE
  operation_recipe_version TEXT;
  operation_recipe_fingerprint TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery transformation executions are immutable history';
  END IF;

  IF NEW."requestFingerprint" !~ '^[0-9a-f]{64}$'
     OR NEW."engineKey" <> 'sharp-png-v1'
     OR NEW."engineVersion" !~ '^(sharp-0[.]35[.]3-libvips-[0-9.]+|sharp-0[.]35[.]6-libvips-8[.]18[.]8)$'
     OR NEW."maxInputBytes" <= 0 OR NEW."maxInputBytes" > 26214400
     OR NEW."maxOutputBytes" <= 0 OR NEW."maxOutputBytes" > 26214400
     OR NEW."maxWidth" <= 0 OR NEW."maxWidth" > 8192
     OR NEW."maxHeight" <= 0 OR NEW."maxHeight" > 8192
     OR NEW."maxPixels" <= 0 OR NEW."maxPixels" > 16777216
     OR NEW."timeoutMs" <= 0 OR NEW."timeoutMs" > 30000
     OR NEW."inputChecksum" !~ '^sha256:[0-9a-f]{64}$'
     OR NEW."inputByteCount" <= 0
     OR jsonb_typeof(NEW."engineCapabilities") <> 'object'
     OR NEW."engineCapabilities"->>'engineKey' <> NEW."engineKey"
     OR NEW."engineCapabilities"->>'engineVersion' <> NEW."engineVersion"
     OR NEW."engineCapabilities"->'recipeVersions' <> '["gallery-transformation-recipe/v1"]'::jsonb
     OR NEW."engineCapabilities"->'capabilities' <> '["image.resize"]'::jsonb
     OR jsonb_typeof(NEW."provenance") <> 'object'
     OR COALESCE(NEW."provenance"->>'evidenceReference', '') = ''
     OR COALESCE(NEW."provenance"->>'authorityReference', '') = ''
     OR COALESCE(NEW."provenance"->>'recordedAt', '') = '' THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution material';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'CLAIMED' OR NEW."version" <> 0
       OR NEW."claimExpiresAt" <= NEW."claimedAt" OR NEW."updatedAt" <> NEW."claimedAt"
       OR NEW."outputChecksum" IS NOT NULL OR NEW."outputByteCount" IS NOT NULL
       OR NEW."outputMimeType" IS NOT NULL OR NEW."outputWidth" IS NOT NULL
       OR NEW."outputHeight" IS NOT NULL OR NEW."resultEvidence" IS NOT NULL
       OR NEW."failureCode" IS NOT NULL OR NEW."failureEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL OR NEW."completedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Gallery transformation execution must begin CLAIMED at version zero';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM "GalleryTransformationOperation" operation
      JOIN "GalleryBinaryValidation" validation
        ON validation."tenantId" = operation."tenantId" AND validation."id" = operation."validationId"
      WHERE operation."tenantId" = NEW."tenantId" AND operation."id" = NEW."transformationId"
        AND operation."state" = 'REGISTERED' AND operation."version" = 0
        AND validation."state" = 'VALID'
        AND validation."observedChecksum" = NEW."inputChecksum"
        AND validation."observedByteCount" = NEW."inputByteCount"
        AND validation."detectedFormat" = 'PNG'
        AND validation."resultEvidence" IS NOT NULL AND validation."completedAt" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Gallery transformation execution requires exact authoritative VALID input';
    END IF;
    IF NEW."retryOfExecutionId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "GalleryTransformationExecution" prior
      WHERE prior."tenantId" = NEW."tenantId" AND prior."id" = NEW."retryOfExecutionId"
        AND prior."transformationId" = NEW."transformationId"
        AND prior."state" IN ('FAILED', 'UNCERTAIN')
    ) THEN
      RAISE EXCEPTION 'Invalid Gallery transformation execution retry lineage';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."state" <> 'CLAIMED' OR OLD."version" <> 0 THEN
    RAISE EXCEPTION 'Terminal Gallery transformation execution is immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','outputChecksum','outputByteCount','outputMimeType','outputWidth',
              'outputHeight','resultEvidence','failureCode','failureEvidence','uncertaintyEvidence',
              'updatedAt','completedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','outputChecksum','outputByteCount','outputMimeType','outputWidth',
              'outputHeight','resultEvidence','failureCode','failureEvidence','uncertaintyEvidence',
              'updatedAt','completedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery transformation execution identity is immutable';
  END IF;
  IF NEW."version" <> 1 OR NEW."state" NOT IN ('ENGINE_SUCCEEDED','FAILED','UNCERTAIN')
     OR NEW."completedAt" IS NULL OR NEW."updatedAt" <> NEW."completedAt" THEN
    RAISE EXCEPTION 'Invalid Gallery transformation execution transition';
  END IF;

  IF NEW."state" = 'ENGINE_SUCCEEDED' THEN
    SELECT operation."recipeVersion", operation."recipeFingerprint"
      INTO operation_recipe_version, operation_recipe_fingerprint
      FROM "GalleryTransformationOperation" operation
      WHERE operation."tenantId" = NEW."tenantId" AND operation."id" = NEW."transformationId";
    IF NEW."completedAt" > NEW."claimExpiresAt"
       OR NEW."outputChecksum" !~ '^sha256:[0-9a-f]{64}$'
       OR NEW."outputByteCount" <= 0 OR NEW."outputByteCount" > NEW."maxOutputBytes"
       OR NEW."outputMimeType" <> 'image/png'
       OR NEW."outputWidth" <= 0 OR NEW."outputWidth" > NEW."maxWidth"
       OR NEW."outputHeight" <= 0 OR NEW."outputHeight" > NEW."maxHeight"
       OR NEW."outputWidth"::bigint * NEW."outputHeight"::bigint > NEW."maxPixels"
       OR jsonb_typeof(NEW."resultEvidence") <> 'object'
       OR NEW."resultEvidence"->>'engineKey' <> NEW."engineKey"
       OR NEW."resultEvidence"->>'engineVersion' <> NEW."engineVersion"
       OR NEW."resultEvidence"->>'recipeVersion' <> operation_recipe_version
       OR NEW."resultEvidence"->>'recipeFingerprint' <> operation_recipe_fingerprint
       OR NEW."resultEvidence"->>'inputChecksum' <> NEW."inputChecksum"
       OR NEW."resultEvidence"->>'inputByteCount' <> NEW."inputByteCount"::text
       OR NEW."resultEvidence"->>'outputChecksum' <> NEW."outputChecksum"
       OR NEW."resultEvidence"->>'outputByteCount' <> NEW."outputByteCount"::text
       OR NEW."resultEvidence"->>'outputMimeType' <> NEW."outputMimeType"
       OR NEW."resultEvidence"->>'outputWidth' <> NEW."outputWidth"::text
       OR NEW."resultEvidence"->>'outputHeight' <> NEW."outputHeight"::text
       OR COALESCE(NEW."resultEvidence"->>'completedAt', '') = ''
       OR NEW."failureCode" IS NOT NULL OR NEW."failureEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid Gallery transformation execution success';
    END IF;
  ELSIF NEW."state" = 'FAILED' THEN
    IF NEW."failureCode" IS NULL OR jsonb_typeof(NEW."failureEvidence") <> 'object'
       OR COALESCE(NEW."failureEvidence"->>'evidenceReference', '') = ''
       OR COALESCE(NEW."failureEvidence"->>'authorityReference', '') = ''
       OR COALESCE(NEW."failureEvidence"->>'recordedAt', '') = ''
       OR NEW."outputChecksum" IS NOT NULL OR NEW."outputByteCount" IS NOT NULL
       OR NEW."outputMimeType" IS NOT NULL OR NEW."outputWidth" IS NOT NULL
       OR NEW."outputHeight" IS NOT NULL OR NEW."resultEvidence" IS NOT NULL
       OR NEW."uncertaintyEvidence" IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid Gallery transformation execution failure';
    END IF;
  ELSE
    IF jsonb_typeof(NEW."uncertaintyEvidence") <> 'object'
       OR COALESCE(NEW."uncertaintyEvidence"->>'code', '') = ''
       OR jsonb_typeof(NEW."uncertaintyEvidence"->'evidence') <> 'object'
       OR COALESCE(NEW."uncertaintyEvidence"->'evidence'->>'evidenceReference', '') = ''
       OR COALESCE(NEW."uncertaintyEvidence"->'evidence'->>'authorityReference', '') = ''
       OR COALESCE(NEW."uncertaintyEvidence"->'evidence'->>'recordedAt', '') = ''
       OR NEW."failureCode" IS NOT NULL OR NEW."failureEvidence" IS NOT NULL
       OR NEW."outputChecksum" IS NOT NULL OR NEW."outputByteCount" IS NOT NULL
       OR NEW."outputMimeType" IS NOT NULL OR NEW."outputWidth" IS NOT NULL
       OR NEW."outputHeight" IS NOT NULL OR NEW."resultEvidence" IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid Gallery transformation execution uncertainty';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
