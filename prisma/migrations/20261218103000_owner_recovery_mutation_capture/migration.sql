BEGIN;

-- Capture actual credential and anchor changes.
-- No recovery execution privileges are introduced.
-- Existing unconditional recovery refusal remains installed.

CREATE FUNCTION public.capture_owner_recovery_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    execution public."OwnerRecoveryExecution"%ROWTYPE;
    mutation_kind text;
    object_id text;
    matching_count bigint;
BEGIN
    IF TG_WHEN <> 'AFTER'
       OR TG_LEVEL <> 'ROW'
       OR TG_OP NOT IN ('INSERT', 'UPDATE')
       OR TG_RELID NOT IN (
           'public."FounderWebAuthnCredential"'::regclass,
           'public."AdministratorCredentialAnchor"'::regclass
       )
    THEN
        RAISE EXCEPTION 'Invalid recovery capture boundary';
    END IF;

    -- Avoid assigning transaction IDs solely for observation.
    IF pg_current_xact_id_if_assigned() IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT count(*) INTO matching_count
    FROM public."OwnerRecoveryExecution" e
    WHERE e."transactionMarker" =
          pg_current_xact_id_if_assigned();

    -- Preserve existing non-recovery operations.
    IF matching_count = 0 THEN
        RETURN NULL;
    END IF;

    IF matching_count <> 1 THEN
        RAISE EXCEPTION 'Ambiguous recovery execution';
    END IF;

    SELECT e.* INTO STRICT execution
    FROM public."OwnerRecoveryExecution" e
    WHERE e."transactionMarker" =
          pg_current_xact_id_if_assigned()
    FOR SHARE;

    IF execution."operation" <> 'REPLACE_CREDENTIAL'
       OR NEW."tenantId" IS DISTINCT FROM execution."tenantId"
       OR NEW."identityId" IS DISTINCT FROM execution."identityId"
       OR NEW."memberId" IS DISTINCT FROM execution."memberId"
       OR NEW."membershipId" IS DISTINCT FROM execution."membershipId"
       OR clock_timestamp() >= execution."expiresAt"
    THEN
        RAISE EXCEPTION 'Recovery mutation scope denied';
    END IF;

    IF TG_RELID =
       'public."FounderWebAuthnCredential"'::regclass
    THEN
        object_id := NEW.id;

        IF TG_OP = 'UPDATE' THEN
            IF OLD."revokedAt" IS NOT NULL
               OR NEW."revokedAt" IS NULL
               OR NEW.id <> execution."targetId"
               OR (
                   to_jsonb(NEW) - 'revokedAt'
               ) IS DISTINCT FROM (
                   to_jsonb(OLD) - 'revokedAt'
               )
            THEN
                RAISE EXCEPTION 'Historical credential mutation denied';
            END IF;

            mutation_kind := 'HISTORICAL_CREDENTIAL_REVOKED';
        ELSE
            IF NEW.id = execution."targetId"
               OR NEW."revokedAt" IS NOT NULL
            THEN
                RAISE EXCEPTION 'Replacement credential mutation denied';
            END IF;

            mutation_kind := 'REPLACEMENT_CREDENTIAL_CREATED';
        END IF;

    ELSE
        object_id := NEW."credentialId";

        IF TG_OP = 'UPDATE' THEN
            IF OLD.version <> 0
               OR NEW.version <> 1
               OR OLD."revokedAt" IS NOT NULL
               OR NEW."revokedAt" IS NULL
               OR NEW."credentialId" <> execution."targetId"
               OR NEW."revocationReference"
                    IS DISTINCT FROM execution."resultReference"
               OR (
                   to_jsonb(NEW)
                   - ARRAY[
                       'version',
                       'revokedAt',
                       'revocationReference'
                   ]::text[]
               ) IS DISTINCT FROM (
                   to_jsonb(OLD)
                   - ARRAY[
                       'version',
                       'revokedAt',
                       'revocationReference'
                   ]::text[]
               )
            THEN
                RAISE EXCEPTION 'Historical anchor mutation denied';
            END IF;

            mutation_kind := 'HISTORICAL_ANCHOR_REVOKED';
        ELSE
            IF NEW."credentialId" = execution."targetId"
               OR NEW.version <> 0
               OR NEW."revokedAt" IS NOT NULL
               OR NEW."revocationReference" IS NOT NULL
               OR NEW."enrollmentReference"
                    IS DISTINCT FROM execution."resultReference"
            THEN
                RAISE EXCEPTION 'Replacement anchor mutation denied';
            END IF;

            mutation_kind := 'REPLACEMENT_ANCHOR_CREATED';
        END IF;
    END IF;

    INSERT INTO public."OwnerRecoveryMutationEvidence" (
        "tenantId",
        "authorizationId",
        "mutationKind",
        "objectId",
        "transactionMarker",
        "recordedAt"
    ) VALUES (
        execution."tenantId",
        execution."authorizationId",
        mutation_kind,
        object_id,
        pg_current_xact_id(),
        clock_timestamp()
    );

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION
    public.capture_owner_recovery_mutation()
FROM PUBLIC;

CREATE TRIGGER owner_recovery_capture_credential
AFTER INSERT OR UPDATE
ON public."FounderWebAuthnCredential"
FOR EACH ROW
EXECUTE FUNCTION public.capture_owner_recovery_mutation();

CREATE TRIGGER owner_recovery_capture_anchor
AFTER INSERT OR UPDATE
ON public."AdministratorCredentialAnchor"
FOR EACH ROW
EXECUTE FUNCTION public.capture_owner_recovery_mutation();

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(
                coalesce(p.proacl, acldefault('f',p.proowner))
            ) a
        WHERE p.oid =
            'public.capture_owner_recovery_mutation()'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected capture function privileges';
    END IF;

    IF EXISTS (
        SELECT FROM pg_class c,
            LATERAL aclexplode(
                coalesce(c.relacl, acldefault('r',c.relowner))
            ) a
        WHERE c.oid =
            'public."OwnerRecoveryMutationEvidence"'::regclass
          AND a.grantee <> c.relowner
    ) THEN
        RAISE EXCEPTION 'Unexpected evidence table privileges';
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
