BEGIN;

-- Explicit canonical relation resolution.
-- Preserve existing permission enforcement semantics.
-- No new privileges or recovery activation.

CREATE OR REPLACE FUNCTION public.tenant_permission_grant_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Permission grant history cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'ACTIVE' OR NEW."version" <> 0 THEN
      RAISE EXCEPTION 'Permission grant must begin ACTIVE at version zero';
    END IF;

    PERFORM 1
    FROM public."TenantMembership" m
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE m."id" = NEW."membershipId"
      AND m."memberId" = NEW."memberId"
      AND m."tenantId" = NEW."tenantId"
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND t."suspensionReason" IS NULL
    FOR SHARE OF m, u, t;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active exact permission prerequisites required';
    END IF;

    RETURN NEW;
  END IF;

  IF ROW(
    NEW."tenantId", NEW."id", NEW."memberId",
    NEW."membershipId", NEW."permission",
    NEW."issuedAt", NEW."issuanceReference"
  ) IS DISTINCT FROM ROW(
    OLD."tenantId", OLD."id", OLD."memberId",
    OLD."membershipId", OLD."permission",
    OLD."issuedAt", OLD."issuanceReference"
  ) THEN
    RAISE EXCEPTION 'Permission grant identity is immutable';
  END IF;

  IF OLD."state" <> 'ACTIVE'
    OR OLD."version" <> 0
    OR NEW."state" <> 'REVOKED'
    OR NEW."version" <> 1 THEN
    RAISE EXCEPTION 'Invalid permission grant transition';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tenant_permission_event_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO pg_catalog
AS $$
DECLARE
  g public."TenantPermissionGrant"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Permission events are immutable';
  END IF;

  NEW."transactionMarker" := pg_current_xact_id()::text;

  SELECT * INTO g
  FROM public."TenantPermissionGrant"
  WHERE "tenantId" = NEW."tenantId"
    AND "id" = NEW."grantId"
  FOR SHARE;

  IF NOT FOUND OR g."version" <> NEW."version" THEN
    RAISE EXCEPTION 'Permission event must match current grant version';
  END IF;

  IF NEW."version" = 0 THEN
    IF NEW."recordedAt" IS DISTINCT FROM g."issuedAt"
      OR NEW."evidenceReference" IS DISTINCT FROM g."issuanceReference" THEN
      RAISE EXCEPTION 'Issuance event mismatch';
    END IF;
  ELSE
    IF NEW."recordedAt" IS DISTINCT FROM g."revokedAt"
      OR NEW."evidenceReference" IS DISTINCT FROM g."revocationReference" THEN
      RAISE EXCEPTION 'Revocation event mismatch';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tenant_permission_require_event() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."TenantPermissionGrantEvent" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."grantId" = NEW."id"
      AND e."version" = NEW."version"
      AND e."transactionMarker" = pg_current_xact_id()::text
      AND (
        (NEW."version" = 0 AND e."action" = 'ISSUE'
          AND e."recordedAt" = NEW."issuedAt"
          AND e."evidenceReference" = NEW."issuanceReference")
        OR
        (NEW."version" = 1 AND e."action" = 'REVOKE'
          AND e."recordedAt" = NEW."revokedAt"
          AND e."evidenceReference" = NEW."revocationReference")
      )
  ) THEN
    RAISE EXCEPTION 'Permission transition requires same-transaction audit evidence';
  END IF;

  RETURN NULL;
END;
$$;

DO $$
DECLARE
    function_name text;
BEGIN
    FOREACH function_name IN ARRAY ARRAY[
        'tenant_permission_grant_guard',
        'tenant_permission_event_guard',
        'tenant_permission_require_event'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT FROM pg_catalog.pg_proc p
            WHERE p.oid = pg_catalog.to_regprocedure(
                'public.' || function_name || '()'
            )
              AND NOT p.prosecdef
              AND p.proconfig =
                  ARRAY['search_path=pg_catalog']
        ) THEN
            RAISE EXCEPTION
                'Permission guard contract mismatch: %',
                function_name;
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT FROM pg_catalog.pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname = 'owner_recovery_requires_mutation'
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
          AND tgfoid =
            'public.prevent_owner_recovery_history_change()'::regprocedure
    ) THEN
        RAISE EXCEPTION
            'Existing unconditional recovery refusal missing';
    END IF;
END;
$$;

COMMIT;
