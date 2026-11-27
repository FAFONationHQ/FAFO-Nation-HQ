CREATE OR REPLACE FUNCTION "protect_gallery_storage_operation_history"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Gallery storage operations are immutable history';
  END IF;
  IF OLD."state" IN ('VERIFIED', 'FAILED', 'CLEANUP_PENDING') THEN
    RAISE EXCEPTION 'Terminal Gallery storage operations are immutable';
  END IF;
  IF (to_jsonb(OLD)
      - ARRAY['state','version','storageReference','storageReceipt',
              'observedChecksum','observedMimeType','observedByteSize',
              'uncertaintyEvidence','verificationEvidence','failureCode',
              'failureEvidence','orphanEvidence','cleanupEvidence','updatedAt',
              'uncertainAt','verifiedAt','failedAt','orphanedAt',
              'cleanupRequestedAt']::text[])
     IS DISTINCT FROM
     (to_jsonb(NEW)
      - ARRAY['state','version','storageReference','storageReceipt',
              'observedChecksum','observedMimeType','observedByteSize',
              'uncertaintyEvidence','verificationEvidence','failureCode',
              'failureEvidence','orphanEvidence','cleanupEvidence','updatedAt',
              'uncertainAt','verifiedAt','failedAt','orphanedAt',
              'cleanupRequestedAt']::text[]) THEN
    RAISE EXCEPTION 'Gallery storage operation request identity is immutable';
  END IF;
  IF NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'Gallery storage operation version must advance exactly once';
  END IF;
  IF (OLD."storageReference" IS NOT NULL
      AND NEW."storageReference" IS DISTINCT FROM OLD."storageReference")
     OR (OLD."storageReceipt" IS NOT NULL
      AND NEW."storageReceipt" IS DISTINCT FROM OLD."storageReceipt")
     OR (OLD."observedChecksum" IS NOT NULL
      AND NEW."observedChecksum" IS DISTINCT FROM OLD."observedChecksum")
     OR (OLD."observedMimeType" IS NOT NULL
      AND NEW."observedMimeType" IS DISTINCT FROM OLD."observedMimeType")
     OR (OLD."observedByteSize" IS NOT NULL
      AND NEW."observedByteSize" IS DISTINCT FROM OLD."observedByteSize")
     OR (OLD."uncertaintyEvidence" IS NOT NULL
      AND NEW."uncertaintyEvidence" IS DISTINCT FROM OLD."uncertaintyEvidence")
     OR (OLD."verificationEvidence" IS NOT NULL
      AND NEW."verificationEvidence" IS DISTINCT FROM OLD."verificationEvidence")
     OR (OLD."failureCode" IS NOT NULL
      AND NEW."failureCode" IS DISTINCT FROM OLD."failureCode")
     OR (OLD."failureEvidence" IS NOT NULL
      AND NEW."failureEvidence" IS DISTINCT FROM OLD."failureEvidence")
     OR (OLD."orphanEvidence" IS NOT NULL
      AND NEW."orphanEvidence" IS DISTINCT FROM OLD."orphanEvidence")
     OR (OLD."cleanupEvidence" IS NOT NULL
      AND NEW."cleanupEvidence" IS DISTINCT FROM OLD."cleanupEvidence")
     OR (OLD."uncertainAt" IS NOT NULL
      AND NEW."uncertainAt" IS DISTINCT FROM OLD."uncertainAt")
     OR (OLD."verifiedAt" IS NOT NULL
      AND NEW."verifiedAt" IS DISTINCT FROM OLD."verifiedAt")
     OR (OLD."failedAt" IS NOT NULL
      AND NEW."failedAt" IS DISTINCT FROM OLD."failedAt")
     OR (OLD."orphanedAt" IS NOT NULL
      AND NEW."orphanedAt" IS DISTINCT FROM OLD."orphanedAt")
     OR (OLD."cleanupRequestedAt" IS NOT NULL
      AND NEW."cleanupRequestedAt" IS DISTINCT FROM OLD."cleanupRequestedAt") THEN
    RAISE EXCEPTION 'Gallery storage operation evidence is immutable';
  END IF;

  IF OLD."state" = 'PENDING' AND NEW."state" = 'UNCERTAIN'
     AND NEW."uncertaintyEvidence" IS NOT NULL AND NEW."uncertainAt" IS NOT NULL
     AND NEW."storageReference" IS NULL AND NEW."storageReceipt" IS NULL
     AND NEW."observedChecksum" IS NULL AND NEW."observedMimeType" IS NULL
     AND NEW."observedByteSize" IS NULL AND NEW."verificationEvidence" IS NULL
     AND NEW."failureCode" IS NULL AND NEW."failureEvidence" IS NULL
     AND NEW."verifiedAt" IS NULL AND NEW."failedAt" IS NULL
     AND NEW."orphanEvidence" IS NULL AND NEW."orphanedAt" IS NULL
     AND NEW."cleanupEvidence" IS NULL AND NEW."cleanupRequestedAt" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" IN ('PENDING', 'UNCERTAIN') AND NEW."state" = 'VERIFIED'
     AND NEW."storageReference" IS NOT NULL AND NEW."storageReceipt" IS NOT NULL
     AND NEW."observedChecksum" IS NOT NULL AND NEW."observedMimeType" IS NOT NULL
     AND NEW."observedByteSize" IS NOT NULL AND NEW."verificationEvidence" IS NOT NULL
     AND NEW."verifiedAt" IS NOT NULL AND NEW."failureCode" IS NULL
     AND NEW."failureEvidence" IS NULL AND NEW."failedAt" IS NULL
     AND NEW."orphanEvidence" IS NULL AND NEW."orphanedAt" IS NULL
     AND NEW."cleanupEvidence" IS NULL AND NEW."cleanupRequestedAt" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" IN ('PENDING', 'UNCERTAIN') AND NEW."state" = 'FAILED'
     AND NEW."failureCode" IS NOT NULL AND NEW."failureEvidence" IS NOT NULL
     AND NEW."failedAt" IS NOT NULL AND NEW."storageReference" IS NULL
     AND NEW."storageReceipt" IS NULL AND NEW."observedChecksum" IS NULL
     AND NEW."observedMimeType" IS NULL AND NEW."observedByteSize" IS NULL
     AND NEW."verificationEvidence" IS NULL AND NEW."verifiedAt" IS NULL
     AND NEW."orphanEvidence" IS NULL AND NEW."orphanedAt" IS NULL
     AND NEW."cleanupEvidence" IS NULL AND NEW."cleanupRequestedAt" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'UNCERTAIN' AND NEW."state" = 'ORPHANED'
     AND NEW."uncertaintyEvidence" IS NOT NULL
     AND NEW."storageReference" IS NOT NULL AND NEW."storageReceipt" IS NOT NULL
     AND NEW."orphanEvidence" IS NOT NULL AND NEW."orphanedAt" IS NOT NULL
     AND NEW."observedChecksum" IS NULL AND NEW."observedMimeType" IS NULL
     AND NEW."observedByteSize" IS NULL AND NEW."verificationEvidence" IS NULL
     AND NEW."verifiedAt" IS NULL AND NEW."failureCode" IS NULL
     AND NEW."failureEvidence" IS NULL AND NEW."failedAt" IS NULL
     AND NEW."cleanupEvidence" IS NULL AND NEW."cleanupRequestedAt" IS NULL THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'ORPHANED' AND NEW."state" = 'CLEANUP_PENDING'
     AND NEW."uncertaintyEvidence" IS NOT NULL
     AND NEW."storageReference" IS NOT NULL AND NEW."storageReceipt" IS NOT NULL
     AND NEW."orphanEvidence" IS NOT NULL AND NEW."orphanedAt" IS NOT NULL
     AND NEW."cleanupEvidence" IS NOT NULL AND NEW."cleanupRequestedAt" IS NOT NULL
     AND NEW."observedChecksum" IS NULL AND NEW."observedMimeType" IS NULL
     AND NEW."observedByteSize" IS NULL AND NEW."verificationEvidence" IS NULL
     AND NEW."verifiedAt" IS NULL AND NEW."failureCode" IS NULL
     AND NEW."failureEvidence" IS NULL AND NEW."failedAt" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid Gallery storage operation state transition';
END;
$$ LANGUAGE plpgsql;
