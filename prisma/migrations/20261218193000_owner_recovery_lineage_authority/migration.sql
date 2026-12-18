BEGIN;

-- Dedicated historical validation authority.
-- No login, mutation privileges or ordinary runtime grants.
-- Recovery commitment remains disabled.

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_roles
        WHERE rolname = 'nrdc_owner_recovery_lineage'
    ) THEN
        RAISE EXCEPTION 'Unexpected existing lineage role';
    END IF;

    IF EXISTS (
        SELECT FROM pg_proc p
        WHERE p.oid IN (
            'public.validate_owner_permission_lineage(text,text,text,text)'::regprocedure,
            'public.execute_owner_recovery_permission_mutation(text,text)'::regprocedure,
            'public.lock_owner_recovery_scope()'::regprocedure
        )
        AND p.proowner <> (
            SELECT oid FROM pg_roles WHERE rolname = current_user
        )
    ) THEN
        RAISE EXCEPTION 'Recovery authority ownership mismatch';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid = 'public."OwnerRecoveryExecution"'::regclass
          AND tgname = 'owner_recovery_requires_mutation'
          AND tgfoid = 'public.prevent_owner_recovery_history_change()'::regprocedure
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION 'Existing recovery refusal missing';
    END IF;
END;
$$;

CREATE ROLE nrdc_owner_recovery_lineage
    NOLOGIN NOSUPERUSER NOBYPASSRLS
    NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;

GRANT USAGE ON SCHEMA public
TO nrdc_owner_recovery_lineage;

GRANT SELECT ON
    public."OwnerRecoveryExecution",
    public."OwnerRecoveryTrust",
    public."TenantPermissionGrant",
    public."TenantPermissionGrantEvent"
TO nrdc_owner_recovery_lineage;

CREATE OR REPLACE FUNCTION public.validate_owner_permission_lineage(
    p_tenant_id text,
    p_member_id text,
    p_membership_id text,
    p_grant_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    grant_row public."TenantPermissionGrant"%ROWTYPE;
    issue_row public."TenantPermissionGrantEvent"%ROWTYPE;
    revoke_row public."TenantPermissionGrantEvent"%ROWTYPE;
    recovery_row public."OwnerRecoveryExecution"%ROWTYPE;
    current_id text := p_grant_id;
    visited text[] := ARRAY[]::text[];
    child_recorded_at timestamptz;
    depth integer := 0;
BEGIN
    IF p_tenant_id IS NULL
       OR p_member_id IS NULL
       OR p_membership_id IS NULL
       OR p_grant_id IS NULL
    THEN
        RETURN false;
    END IF;

    IF current_setting('transaction_isolation')
        <> 'serializable'
    THEN
        RETURN false;
    END IF;

    LOOP
        depth := depth + 1;

        IF depth > 128
           OR current_id = ANY(visited)
        THEN
            RETURN false;
        END IF;

        visited := array_append(visited, current_id);

        SELECT g.* INTO STRICT grant_row
        FROM public."TenantPermissionGrant" g
        WHERE g."tenantId" = p_tenant_id
          AND g."memberId" = p_member_id
          AND g."membershipId" = p_membership_id
          AND g.id = current_id
          AND g.permission = 'permission.manage';

        SELECT e.* INTO STRICT issue_row
        FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = p_tenant_id
          AND e."grantId" = current_id
          AND e.version = 0
          AND e.action = 'ISSUE'
          AND e."subjectId" = p_member_id
          AND e."evidenceReference" =
              grant_row."issuanceReference"
          AND e."recordedAt" = grant_row."issuedAt"
          AND e."transactionMarker" ~ '^[0-9]+$'
          AND e."transactionMarker" <>
              pg_current_xact_id()::text;

        IF grant_row.state = 'ACTIVE' THEN
            IF depth <> 1
               OR grant_row.version <> 0
               OR grant_row."revokedAt" IS NOT NULL
               OR grant_row."revocationReference" IS NOT NULL
            THEN
                RETURN false;
            END IF;

        ELSIF grant_row.state = 'REVOKED' THEN
            IF grant_row.version <> 1
               OR grant_row."revokedAt" IS NULL
               OR grant_row."revocationReference" IS NULL
            THEN
                RETURN false;
            END IF;

            SELECT e.* INTO STRICT revoke_row
            FROM public."TenantPermissionGrantEvent" e
            WHERE e."tenantId" = p_tenant_id
              AND e."grantId" = current_id
              AND e.version = 1
              AND e.action = 'REVOKE'
              AND e."subjectId" = p_member_id
              AND e."recordedAt" = grant_row."revokedAt"
              AND e."evidenceReference" =
                  grant_row."revocationReference"
              AND e."transactionMarker" ~ '^[0-9]+$'
              AND e."transactionMarker" <>
                  pg_current_xact_id()::text;

            IF child_recorded_at IS NOT NULL
               AND revoke_row."recordedAt" AT TIME ZONE 'UTC'
                   > child_recorded_at
            THEN
                RETURN false;
            END IF;
        ELSE
            RETURN false;
        END IF;

        IF current_id = 'initial-permission-manage-v1' THEN
            RETURN issue_row."operationId" =
                       'initial-administrator-commissioning-v1'
               AND issue_row."authorityReference" =
                       'offline-database-owner-v1';
        END IF;

        SELECT r.* INTO STRICT recovery_row
        FROM public."OwnerRecoveryExecution" r
        WHERE r."tenantId" = p_tenant_id
          AND r."memberId" = p_member_id
          AND r."membershipId" = p_membership_id
          AND r."operation" = 'RESTORE_PERMISSION_MANAGE'
          AND r."replacementFingerprint" IS NULL
          AND r."resultReference" = issue_row."operationId"
          AND r."authorizationDigest" =
              issue_row."evidenceReference"
          AND r."trustKeyId" =
              issue_row."authorityReference"
          AND r."transactionMarker"::text =
              issue_row."transactionMarker"
          AND r."transactionMarker" <>
              pg_current_xact_id()
          AND r."targetId" <> current_id;

        IF current_id <>
               'owner-recovery-' || recovery_row."resultReference"
           OR grant_row."issuedAt" AT TIME ZONE 'UTC'
               < date_trunc(
                   'milliseconds',
                   recovery_row."recordedAt"
                 )
           OR grant_row."issuedAt" AT TIME ZONE 'UTC'
               >= recovery_row."expiresAt"
        THEN
            RETURN false;
        END IF;

        PERFORM 1
        FROM public."OwnerRecoveryTrust" t
        WHERE t."tenantId" = recovery_row."tenantId"
          AND t."trustKeyId" = recovery_row."trustKeyId"
          AND t."identityId" = recovery_row."identityId"
          AND t."memberId" = recovery_row."memberId"
          AND t."membershipId" = recovery_row."membershipId"
          AND t."registeredAt" <= recovery_row."issuedAt"
          AND (
              t."revokedAt" IS NULL
              OR t."revokedAt" > recovery_row."recordedAt"
          );

        IF NOT FOUND THEN
            RETURN false;
        END IF;

        child_recorded_at := recovery_row."recordedAt";
        current_id := recovery_row."targetId";
    END LOOP;

EXCEPTION
    WHEN no_data_found OR too_many_rows THEN
        RETURN false;
END;
$$;
CREATE POLICY owner_recovery_lineage_execution_read
ON public."OwnerRecoveryExecution"
FOR SELECT
TO nrdc_owner_recovery_lineage
USING (
    operation = 'RESTORE_PERMISSION_MANAGE'
    AND "transactionMarker" <> pg_current_xact_id()
);

CREATE POLICY owner_recovery_lineage_trust_read
ON public."OwnerRecoveryTrust"
FOR SELECT
TO nrdc_owner_recovery_lineage
USING (true);

ALTER FUNCTION public.validate_owner_permission_lineage(
    text,text,text,text
)
OWNER TO nrdc_owner_recovery_lineage;

REVOKE ALL ON FUNCTION
    public.validate_owner_permission_lineage(text,text,text,text)
FROM PUBLIC;

-- Preserve access for the existing private authority consumers.

DO $$
DECLARE
    consumer record;
BEGIN
    FOR consumer IN
        SELECT DISTINCT r.rolname
        FROM pg_proc p
        JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.oid IN (
            'public.execute_owner_recovery_permission_mutation(text,text)'::regprocedure,
            'public.lock_owner_recovery_scope()'::regprocedure
        )
    LOOP
        EXECUTE format(
            'GRANT EXECUTE ON FUNCTION public.validate_owner_permission_lineage(text,text,text,text) TO %I',
            consumer.rolname
        );
    END LOOP;
END;
$$;

DO $$
DECLARE
    relation text;
    privilege text;
BEGIN
    FOREACH relation IN ARRAY ARRAY[
        'public."OwnerRecoveryExecution"',
        'public."OwnerRecoveryTrust"',
        'public."TenantPermissionGrant"',
        'public."TenantPermissionGrantEvent"'
    ]
    LOOP
        IF NOT has_table_privilege(
            'nrdc_owner_recovery_lineage', relation, 'SELECT'
        ) THEN
            RAISE EXCEPTION 'Missing lineage read privilege';
        END IF;

        FOREACH privilege IN ARRAY ARRAY[
            'INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'
        ]
        LOOP
            IF has_table_privilege(
                'nrdc_owner_recovery_lineage', relation, privilege
            ) THEN
                RAISE EXCEPTION 'Unexpected lineage privilege: %', privilege;
            END IF;
        END LOOP;
    END LOOP;

    IF EXISTS (
        SELECT FROM pg_roles r
        WHERE r.rolname = 'nrdc_owner_recovery_lineage'
          AND (
              r.rolcanlogin OR r.rolsuper OR r.rolbypassrls
              OR r.rolcreaterole OR r.rolcreatedb OR r.rolinherit
          )
    ) THEN
        RAISE EXCEPTION 'Lineage authority exceeds approved boundary';
    END IF;

    IF EXISTS (
        SELECT FROM pg_auth_members m
        JOIN pg_roles r ON r.oid = m.roleid OR r.oid = m.member
        WHERE r.rolname = 'nrdc_owner_recovery_lineage'
    ) THEN
        RAISE EXCEPTION 'Unexpected lineage role membership';
    END IF;
END;
$$;

COMMIT;