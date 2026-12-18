BEGIN;

CREATE FUNCTION public.validate_owner_permission_lineage(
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
          AND g.permission = 'permission.manage'
        FOR SHARE;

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
              pg_current_xact_id()::text
        FOR SHARE;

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
                  pg_current_xact_id()::text
            FOR SHARE;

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
          AND r."targetId" <> current_id
        FOR SHARE;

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
          )
        FOR SHARE;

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

REVOKE ALL ON FUNCTION
    public.validate_owner_permission_lineage(text,text,text,text)
FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_proc p
        CROSS JOIN LATERAL aclexplode(
            coalesce(p.proacl, acldefault('f',p.proowner))
        ) a
        WHERE p.oid =
            'public.validate_owner_permission_lineage(text,text,text,text)'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected lineage validator authority';
    END IF;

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
