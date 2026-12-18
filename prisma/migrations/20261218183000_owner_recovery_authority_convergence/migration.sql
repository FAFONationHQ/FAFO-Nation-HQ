BEGIN;

CREATE OR REPLACE FUNCTION public.execute_owner_recovery_permission_mutation(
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

    -- Historical authority is established by canonical lineage.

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

    IF public.validate_owner_permission_lineage(
        historical."tenantId",
        historical."memberId",
        historical."membershipId",
        historical.id
    ) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Historical grant lineage denied';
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

CREATE OR REPLACE FUNCTION public.lock_owner_recovery_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
BEGIN
    IF TG_OP <> 'INSERT' OR TG_RELID NOT IN (
        'public."OwnerRecoveryTrust"'::regclass,'public."OwnerRecoveryExecution"'::regclass)
       OR NEW."tenantId" <> 'fafo-nation' THEN
        RAISE EXCEPTION 'Invalid recovery boundary';
    END IF;
    PERFORM 1 FROM public."CommunityMembershipNumber" n
    JOIN public."TenantMembership" m ON m.id=n."membershipId"
        AND m."memberId"=n."memberId" AND m."tenantId"=n."tenantId"
    JOIN public."AuthenticationIdentity" i ON i."memberId"=m."memberId"
    JOIN public."User" u ON u.id=m."memberId"
    JOIN public."Tenant" t ON t.id=m."tenantId"
    WHERE n."memberNumber"=1 AND m."tenantId"=NEW."tenantId"
      AND i.id=NEW."identityId" AND u.id=NEW."memberId" AND m.id=NEW."membershipId"
      AND i.status='ACTIVE' AND i."revokedAt" IS NULL AND i."revocationReason" IS NULL
      AND m.status='ACTIVE' AND u.status='ACTIVE' AND t.status='ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL AND m."suspensionReason" IS NULL
      AND u."suspensionEffectiveAt" IS NULL AND u."suspensionReason" IS NULL
      AND t."suspensionEffectiveAt" IS NULL AND t."suspensionReason" IS NULL
    FOR SHARE OF n,m,i,u,t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive recovery owner'; END IF;

    IF TG_TABLE_NAME = 'OwnerRecoveryExecution' THEN
        PERFORM 1 FROM public."OwnerRecoveryTrust" r
        WHERE r."tenantId"=NEW."tenantId" AND r."trustKeyId"=NEW."trustKeyId"
          AND r."revokedAt" IS NULL AND r."registeredAt" <= NEW."issuedAt"
        FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Inactive recovery trust'; END IF;
        NEW."recordedAt" := clock_timestamp();
        RETURN NEW;
    END IF;

    PERFORM 1
    FROM public."TenantPermissionGrant" g
    WHERE g."tenantId" = NEW."tenantId"
      AND g."memberId" = NEW."memberId"
      AND g."membershipId" = NEW."membershipId"
      AND g.permission = 'permission.manage'
      AND g.state = 'ACTIVE'
      AND g.version = 0
      AND public.validate_owner_permission_lineage(
          g."tenantId",
          g."memberId",
          g."membershipId",
          g.id
      ) IS TRUE
    FOR SHARE OF g;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Founder grant lineage required';
    END IF;

    PERFORM 1 FROM public."FounderWebAuthnCredential" c
    JOIN public."AdministratorCredentialAnchor" a ON a."credentialId"=c.id
      AND a."tenantId"=c."tenantId" AND a."identityId"=c."identityId"
      AND a."memberId"=c."memberId" AND a."membershipId"=c."membershipId"
    WHERE c.id=NEW."credentialId" AND c."tenantId"=NEW."tenantId"
      AND c."identityId"=NEW."identityId" AND c."memberId"=NEW."memberId"
      AND c."membershipId"=NEW."membershipId" AND c."revokedAt" IS NULL
      AND a."revokedAt" IS NULL AND a.version=0
      AND a."publicKeySha256"=encode(sha256(c."publicKey"),'hex')
      AND a."trustedCounter"=NEW."previousCounter"
    FOR UPDATE OF a FOR SHARE OF c;
    IF NOT FOUND THEN RAISE EXCEPTION 'Founder credential required'; END IF;
    UPDATE public."AdministratorCredentialAnchor"
       SET "trustedCounter"=NEW."verifiedCounter"
     WHERE "tenantId"=NEW."tenantId" AND "credentialId"=NEW."credentialId"
       AND "trustedCounter"=NEW."previousCounter";
    IF NOT FOUND THEN RAISE EXCEPTION 'Anchor counter conflict'; END IF;
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    validator_owner oid;
    function_row record;
BEGIN
    SELECT p.proowner INTO STRICT validator_owner
    FROM pg_proc p
    WHERE p.oid =
        'public.validate_owner_permission_lineage(text,text,text,text)'::regprocedure;

    FOR function_row IN
        SELECT p.*
        FROM pg_proc p
        WHERE p.oid IN (
            'public.execute_owner_recovery_permission_mutation(text,text)'::regprocedure,
            'public.lock_owner_recovery_scope()'::regprocedure
        )
    LOOP
        IF function_row.proowner <> validator_owner
           OR NOT function_row.prosecdef
           OR NOT (
               'search_path=pg_catalog' =
                   ANY(function_row.proconfig)
           )
        THEN
            RAISE EXCEPTION 'Recovery authority ownership mismatch';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM aclexplode(
                coalesce(
                    function_row.proacl,
                    acldefault('f',function_row.proowner)
                )
            ) a
            WHERE a.grantee <> function_row.proowner
        ) THEN
            RAISE EXCEPTION 'Unexpected recovery consumer authority';
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger t
        WHERE t.tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND t.tgname = 'owner_recovery_requires_mutation'
          AND t.tgfoid =
            'public.prevent_owner_recovery_history_change()'::regprocedure
          AND t.tgenabled = 'O'
          AND t.tgdeferrable
          AND t.tginitdeferred
    ) THEN
        RAISE EXCEPTION 'Recovery refusal must remain installed';
    END IF;
END;
$$;

COMMIT;
