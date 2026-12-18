BEGIN;

-- Explicit recovery mutation evidence foundation.
-- Evidence remains inaccessible to ordinary runtime roles.
-- No recovery activation or mutation privileges are introduced.

CREATE TABLE public."OwnerRecoveryMutationEvidence" (
    "tenantId" text NOT NULL,
    "authorizationId" text NOT NULL,
    "mutationKind" text NOT NULL,
    "objectId" text NOT NULL,
    "transactionMarker" xid8 NOT NULL,
    "recordedAt" timestamptz NOT NULL,

    CONSTRAINT owner_recovery_mutation_evidence_pk
        PRIMARY KEY (
            "tenantId",
            "authorizationId",
            "mutationKind"
        ),

    CONSTRAINT owner_recovery_mutation_execution_fk
        FOREIGN KEY ("tenantId", "authorizationId")
        REFERENCES public."OwnerRecoveryExecution"
            ("tenantId", "authorizationId")
        ON DELETE RESTRICT
        ON UPDATE RESTRICT,

    CONSTRAINT owner_recovery_mutation_kind_check
        CHECK ("mutationKind" IN (
            'HISTORICAL_CREDENTIAL_REVOKED',
            'HISTORICAL_ANCHOR_REVOKED',
            'REPLACEMENT_CREDENTIAL_CREATED',
            'REPLACEMENT_ANCHOR_CREATED'
        )),

    CONSTRAINT owner_recovery_mutation_object_check
        CHECK (
            length("objectId") BETWEEN 1 AND 1024
        )
);

ALTER TABLE public."OwnerRecoveryMutationEvidence"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."OwnerRecoveryMutationEvidence"
    FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public."OwnerRecoveryMutationEvidence"
FROM PUBLIC;

CREATE FUNCTION public.guard_owner_recovery_mutation_evidence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog
AS $$
DECLARE
    execution public."OwnerRecoveryExecution"%ROWTYPE;
BEGIN
    IF TG_RELID <>
       'public."OwnerRecoveryMutationEvidence"'::regclass
    THEN
        RAISE EXCEPTION 'Invalid mutation evidence boundary';
    END IF;

    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Recovery mutation evidence is immutable';
    END IF;

    SELECT e.* INTO STRICT execution
    FROM public."OwnerRecoveryExecution" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."authorizationId" = NEW."authorizationId"
    FOR SHARE;

    IF execution."operation" <> 'REPLACE_CREDENTIAL'
       OR execution."transactionMarker"
           IS DISTINCT FROM pg_current_xact_id()
    THEN
        RAISE EXCEPTION 'Mutation execution binding denied';
    END IF;

    NEW."transactionMarker" := pg_current_xact_id();
    NEW."recordedAt" := clock_timestamp();

    IF NEW."recordedAt" < execution."recordedAt"
       OR NEW."recordedAt" >= execution."expiresAt"
    THEN
        RAISE EXCEPTION 'Mutation evidence freshness denied';
    END IF;

    IF NEW."mutationKind" IN (
        'HISTORICAL_CREDENTIAL_REVOKED',
        'HISTORICAL_ANCHOR_REVOKED'
    ) AND NEW."objectId" <> execution."targetId"
    THEN
        RAISE EXCEPTION 'Historical mutation target denied';
    END IF;

    IF NEW."mutationKind" IN (
        'REPLACEMENT_CREDENTIAL_CREATED',
        'REPLACEMENT_ANCHOR_CREATED'
    ) AND NEW."objectId" = execution."targetId"
    THEN
        RAISE EXCEPTION 'Replacement mutation target denied';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
    public.guard_owner_recovery_mutation_evidence()
FROM PUBLIC;

CREATE TRIGGER owner_recovery_mutation_evidence_guard
BEFORE INSERT OR UPDATE OR DELETE
ON public."OwnerRecoveryMutationEvidence"
FOR EACH ROW
EXECUTE FUNCTION
    public.guard_owner_recovery_mutation_evidence();

CREATE TRIGGER owner_recovery_mutation_evidence_no_truncate
BEFORE TRUNCATE
ON public."OwnerRecoveryMutationEvidence"
FOR EACH STATEMENT
EXECUTE FUNCTION
    public.guard_owner_recovery_mutation_evidence();

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_class c,
            LATERAL aclexplode(
                coalesce(c.relacl, acldefault('r',c.relowner))
            ) a
        WHERE c.oid =
            'public."OwnerRecoveryMutationEvidence"'::regclass
          AND a.grantee <> c.relowner
    ) THEN
        RAISE EXCEPTION 'Unexpected mutation evidence privileges';
    END IF;

    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(
                coalesce(p.proacl, acldefault('f',p.proowner))
            ) a
        WHERE p.oid =
            'public.guard_owner_recovery_mutation_evidence()'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected evidence function privileges';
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
