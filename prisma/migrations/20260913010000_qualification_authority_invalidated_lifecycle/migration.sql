-- F09 qualification authority lifecycle contract correction.
-- Preserve existing values and records while adding the approved recoverable invalidated state.

BEGIN;

ALTER TYPE "QualificationAuthorityLifecycle" ADD VALUE 'INVALIDATED' AFTER 'ACTIVE';

COMMIT;
