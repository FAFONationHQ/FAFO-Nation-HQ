BEGIN;

-- Recovery remains non-executable until reciprocal mutation
-- enforcement is implemented and qualified.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public."OwnerRecoveryExecution"
    ) THEN
        RAISE EXCEPTION
            'Unexpected recovery history before transaction binding';
    END IF;
END;
$$;

ALTER TABLE public."OwnerRecoveryExecution"
    ADD COLUMN "transactionMarker" xid8 NOT NULL;

ALTER TABLE public."OwnerRecoveryExecution"
    ADD CONSTRAINT owner_recovery_result_reference_unique
    UNIQUE ("tenantId", "resultReference");

CREATE FUNCTION public.mark_owner_recovery_transaction()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $$
BEGIN
    IF TG_OP <> 'INSERT'
       OR TG_RELID <>
          'public."OwnerRecoveryExecution"'::regclass
    THEN
        RAISE EXCEPTION 'Invalid recovery transaction marker boundary';
    END IF;

    NEW."transactionMarker" := pg_current_xact_id();

    RETURN NEW;
END;
$$;

CREATE TRIGGER zz_owner_recovery_transaction_marker
BEFORE INSERT ON public."OwnerRecoveryExecution"
FOR EACH ROW
EXECUTE FUNCTION public.mark_owner_recovery_transaction();

CREATE FUNCTION public.require_owner_recovery_freshness()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $$
DECLARE
    observed_at timestamptz;
BEGIN
    IF TG_OP <> 'INSERT'
       OR TG_RELID <>
          'public."OwnerRecoveryExecution"'::regclass
    THEN
        RAISE EXCEPTION 'Invalid recovery freshness boundary';
    END IF;

    observed_at := clock_timestamp();

    IF NEW."transactionMarker"
           IS DISTINCT FROM pg_current_xact_id()
       OR observed_at < NEW."recordedAt"
       OR observed_at < NEW."issuedAt"
       OR observed_at >= NEW."expiresAt"
    THEN
        RAISE EXCEPTION 'Recovery transaction freshness denied';
    END IF;

    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER owner_recovery_commit_freshness
AFTER INSERT ON public."OwnerRecoveryExecution"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.require_owner_recovery_freshness();

REVOKE ALL ON FUNCTION
    public.mark_owner_recovery_transaction(),
    public.require_owner_recovery_freshness()
FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(p.proacl) a
        WHERE p.oid IN (
            'public.mark_owner_recovery_transaction()'::regprocedure,
            'public.require_owner_recovery_freshness()'::regprocedure
        )
        AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected recovery function privileges';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname = 'owner_recovery_requires_mutation'
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
          AND tgfoid =
            'public.prevent_owner_recovery_history_change()'::regprocedure
    ) THEN
        RAISE EXCEPTION 'Existing recovery refusal not preserved';
    END IF;
END;
$$;

COMMIT;
