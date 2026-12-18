BEGIN;

-- Controlled restoration of the original owner permission.
-- No historical grant reactivation.
-- No ordinary runtime execution grants.
-- Existing unconditional recovery refusal remains installed.

CREATE FUNCTION public.execute_owner_recovery_permission_mutation(
    p_tenant_id text,
    p_authorization_id text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    execution public."OwnerRecoveryExecution"%ROWTYPE;
    historical public."TenantPermissionGrant"%ROWTYPE;
    new_grant_id text;
    mutation_time timestamp(3);
BEGIN
    IF p_tenant_id IS NULL
       OR p_authorization_id IS NULL
    THEN
        RAISE EXCEPTION 'Recovery execution identity required';
    END IF;

    IF current_setting('transaction_isolation') <> 'serializable' THEN
        RAISE EXCEPTION 'Serializable recovery transaction required';
    END IF;

    SELECT e.* INTO STRICT execution
    FROM public."OwnerRecoveryExecution" e
    WHERE e."tenantId" = p_tenant_id
      AND e."authorizationId" = p_authorization_id
      AND e."transactionMarker" = pg_current_xact_id()
    FOR SHARE;

    IF execution."operation" <> 'RESTORE_PERMISSION_MANAGE'
       OR execution."replacementFingerprint" IS NOT NULL
       OR execution."resultReference" !~ '^[a-f0-9]{64}$'
       OR clock_timestamp() < execution."recordedAt"
       OR clock_timestamp() >= execution."expiresAt"
    THEN
        RAISE EXCEPTION 'Permission recovery execution denied';
    END IF;

    IF (
        SELECT count(*)
        FROM public."OwnerRecoveryExecution" e
        WHERE e."transactionMarker" = pg_current_xact_id()
    ) <> 1 THEN
        RAISE EXCEPTION 'Ambiguous recovery transaction';
    END IF;

    -- V1 restoration is limited to the original commissioned
    -- permission. Subsequent restoration lineage is not
    -- admitted until its complete authority chain is qualified.

    IF execution."targetId" <> 'initial-permission-manage-v1' THEN
        RAISE EXCEPTION 'Historical grant lineage not admitted';
    END IF;

    SELECT g.* INTO STRICT historical
    FROM public."TenantPermissionGrant" g
    WHERE g."tenantId" = execution."tenantId"
      AND g.id = execution."targetId"
      AND g."memberId" = execution."memberId"
      AND g."membershipId" = execution."membershipId"
      AND g.permission = 'permission.manage'
      AND g.state = 'REVOKED'
      AND g.version = 1
      AND g."revokedAt" IS NOT NULL
      AND g."revocationReference" IS NOT NULL
    FOR UPDATE;

    IF NOT EXISTS (
        SELECT FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = historical."tenantId"
          AND e."grantId" = historical.id
          AND e.version = 0
          AND e.action = 'ISSUE'
          AND e."operationId" =
              'initial-administrator-commissioning-v1'
          AND e."subjectId" = historical."memberId"
          AND e."evidenceReference" =
              historical."issuanceReference"
          AND e."recordedAt" = historical."issuedAt"
          AND e."transactionMarker" <>
              pg_current_xact_id()::text
    ) THEN
        RAISE EXCEPTION 'Original commissioning evidence missing';
    END IF;

    IF NOT EXISTS (
        SELECT FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = historical."tenantId"
          AND e."grantId" = historical.id
          AND e.version = 1
          AND e.action = 'REVOKE'
          AND e."subjectId" = historical."memberId"
          AND e."evidenceReference" =
              historical."revocationReference"
          AND e."recordedAt" = historical."revokedAt"
          AND e."transactionMarker" <>
              pg_current_xact_id()::text
    ) THEN
        RAISE EXCEPTION 'Historical revocation evidence missing';
    END IF;

    IF EXISTS (
        SELECT FROM public."TenantPermissionGrant" g
        WHERE g."tenantId" = execution."tenantId"
          AND g."memberId" = execution."memberId"
          AND g."membershipId" = execution."membershipId"
          AND g.permission = 'permission.manage'
          AND g.state = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'Active permission already exists';
    END IF;

    new_grant_id :=
        'owner-recovery-' || execution."resultReference";

    IF EXISTS (
        SELECT FROM public."TenantPermissionGrant" g
        WHERE g."tenantId" = execution."tenantId"
          AND g.id = new_grant_id
    )
    OR EXISTS (
        SELECT FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = execution."tenantId"
          AND e."operationId" = execution."resultReference"
    ) THEN
        RAISE EXCEPTION 'Recovery result identity already exists';
    END IF;

    IF clock_timestamp() >= execution."expiresAt" THEN
        RAISE EXCEPTION 'Recovery authorization expired';
    END IF;

    mutation_time :=
        date_trunc(
            'milliseconds',
            clock_timestamp() AT TIME ZONE 'UTC'
        );

    -- Create a new grant. Never modify the historical grant.

    INSERT INTO public."TenantPermissionGrant" (
        "tenantId",
        id,
        "memberId",
        "membershipId",
        permission,
        state,
        version,
        "issuedAt",
        "issuanceReference"
    ) VALUES (
        execution."tenantId",
        new_grant_id,
        execution."memberId",
        execution."membershipId",
        'permission.manage',
        'ACTIVE',
        0,
        mutation_time,
        execution."authorizationDigest"
    );

    INSERT INTO public."TenantPermissionGrantEvent" (
        "tenantId",
        "grantId",
        version,
        action,
        "operationId",
        "subjectId",
        "evidenceReference",
        "authorityReference",
        "recordedAt",
        "transactionMarker"
    ) VALUES (
        execution."tenantId",
        new_grant_id,
        0,
        'ISSUE',
        execution."resultReference",
        execution."memberId",
        execution."authorizationDigest",
        execution."trustKeyId",
        mutation_time,
        pg_current_xact_id()::text
    );

    IF (
        SELECT count(*)
        FROM public."TenantPermissionGrant" g
        WHERE g."tenantId" = execution."tenantId"
          AND g."memberId" = execution."memberId"
          AND g."membershipId" = execution."membershipId"
          AND g.permission = 'permission.manage'
          AND g.state = 'ACTIVE'
    ) <> 1 THEN
        RAISE EXCEPTION 'Restored permission state ambiguous';
    END IF;

    IF clock_timestamp() >= execution."expiresAt" THEN
        RAISE EXCEPTION 'Recovery mutation deadline exceeded';
    END IF;

    -- Deferred reciprocal evidence checks remain installed.
    -- No early constraint evaluation or commit authority.

    RETURN new_grant_id;
END;
$$;

REVOKE ALL ON FUNCTION
    public.execute_owner_recovery_permission_mutation(text,text)
FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(
                coalesce(p.proacl,acldefault('f',p.proowner))
            ) a
        WHERE p.oid =
            'public.execute_owner_recovery_permission_mutation(text,text)'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected permission executor privileges';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname =
            'owner_recovery_permission_reciprocity'
          AND tgfoid =
            'public.require_owner_recovery_permission_evidence()'::regprocedure
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION 'Permission reciprocity binding missing';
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
