BEGIN;

-- Permission recovery evidence qualification.
-- No recovery execution authority is introduced.
-- The existing unconditional refusal remains installed.

CREATE FUNCTION public.require_owner_recovery_permission_evidence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    historical public."TenantPermissionGrant"%ROWTYPE;
    restored public."TenantPermissionGrant"%ROWTYPE;
    issuance public."TenantPermissionGrantEvent"%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT'
       OR TG_RELID <>
          'public."OwnerRecoveryExecution"'::regclass
    THEN
        RAISE EXCEPTION 'Invalid recovery evidence boundary';
    END IF;

    IF NEW."operation" <> 'RESTORE_PERMISSION_MANAGE' THEN
        RETURN NULL;
    END IF;

    IF NEW."transactionMarker"
       IS DISTINCT FROM pg_current_xact_id()
       OR NEW."replacementFingerprint" IS NOT NULL
       OR NEW."resultReference" !~ '^[a-f0-9]{64}$'
    THEN
        RAISE EXCEPTION 'Invalid permission recovery evidence';
    END IF;

    SELECT g.* INTO STRICT historical
    FROM public."TenantPermissionGrant" g
    WHERE g."tenantId" = NEW."tenantId"
      AND g.id = NEW."targetId"
      AND g."memberId" = NEW."memberId"
      AND g."membershipId" = NEW."membershipId"
      AND g.permission = 'permission.manage'
      AND g.state = 'REVOKED'
      AND g.version = 1
      AND g."revokedAt" IS NOT NULL
      AND g."revocationReference" IS NOT NULL
    FOR SHARE;

    IF NOT EXISTS (
        SELECT 1
        FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = historical."tenantId"
          AND e."grantId" = historical.id
          AND e.version = 0
          AND e.action = 'ISSUE'
          AND e."recordedAt" = historical."issuedAt"
          AND e."evidenceReference" =
              historical."issuanceReference"
          AND e."transactionMarker" ~ '^[0-9]+$'
          AND e."transactionMarker" <>
              NEW."transactionMarker"::text
    ) OR NOT EXISTS (
        SELECT 1
        FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = historical."tenantId"
          AND e."grantId" = historical.id
          AND e.version = 1
          AND e.action = 'REVOKE'
          AND e."recordedAt" = historical."revokedAt"
          AND e."evidenceReference" =
              historical."revocationReference"
          AND e."transactionMarker" ~ '^[0-9]+$'
          AND e."transactionMarker" <>
              NEW."transactionMarker"::text
    ) THEN
        RAISE EXCEPTION 'Historical recovery grant evidence denied';
    END IF;

    SELECT e.* INTO STRICT issuance
    FROM public."TenantPermissionGrantEvent" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."operationId" = NEW."resultReference"
      AND e.version = 0
      AND e.action = 'ISSUE'
      AND e."subjectId" = NEW."memberId"
      AND e."authorityReference" = NEW."trustKeyId"
      AND e."evidenceReference" = NEW."authorizationDigest"
      AND e."transactionMarker" =
          NEW."transactionMarker"::text;

    SELECT g.* INTO STRICT restored
    FROM public."TenantPermissionGrant" g
    WHERE g."tenantId" = NEW."tenantId"
      AND g.id = issuance."grantId"
      AND g.id <> historical.id
      AND g.id <> 'initial-permission-manage-v1'
      AND g."memberId" = NEW."memberId"
      AND g."membershipId" = NEW."membershipId"
      AND g.permission = 'permission.manage'
      AND g.state = 'ACTIVE'
      AND g.version = 0
      AND g."revokedAt" IS NULL
      AND g."revocationReference" IS NULL
      AND g."issuanceReference" =
          NEW."authorizationDigest"
      AND g."issuedAt" = issuance."recordedAt"
    FOR SHARE;

    IF restored."issuedAt" AT TIME ZONE 'UTC'
           < date_trunc('milliseconds', NEW."recordedAt")
       OR restored."issuedAt" AT TIME ZONE 'UTC'
           >= NEW."expiresAt"
       OR (
           SELECT count(*)
           FROM public."TenantPermissionGrant" g
           WHERE g."tenantId" = NEW."tenantId"
             AND g."memberId" = NEW."memberId"
             AND g."membershipId" = NEW."membershipId"
             AND g.permission = 'permission.manage'
             AND g.state = 'ACTIVE'
       ) <> 1
    THEN
        RAISE EXCEPTION 'Restored permission scope denied';
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION
    public.require_owner_recovery_permission_evidence()
FROM PUBLIC;

CREATE CONSTRAINT TRIGGER owner_recovery_permission_reciprocity
AFTER INSERT ON public."OwnerRecoveryExecution"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION
    public.require_owner_recovery_permission_evidence();

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(p.proacl) a
        WHERE p.oid =
            'public.require_owner_recovery_permission_evidence()'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected recovery evidence privileges';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname = 'owner_recovery_requires_mutation'
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
          AND tgfoid =
            'public.prevent_owner_recovery_history_change()'::regprocedure
    ) THEN
        RAISE EXCEPTION 'Existing recovery refusal missing';
    END IF;
END;
$$;

COMMIT;
