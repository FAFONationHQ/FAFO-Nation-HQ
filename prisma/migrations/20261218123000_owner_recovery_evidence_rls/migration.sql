BEGIN;

-- Explicit RLS participation for the protected capture owner.
-- No new login roles, memberships or table grants.
-- No superuser or BYPASSRLS requirement is introduced.
-- Existing unconditional recovery refusal remains installed.

DO $$
DECLARE
    capture_owner oid;
    capture_role text;
    guard_owner oid;
    evidence_owner oid;
    execution_owner oid;
BEGIN
    SELECT proowner INTO STRICT capture_owner
    FROM pg_proc
    WHERE oid =
        'public.capture_owner_recovery_mutation()'::regprocedure;

    SELECT proowner INTO STRICT guard_owner
    FROM pg_proc
    WHERE oid =
        'public.require_owner_recovery_credential_evidence()'::regprocedure;

    SELECT relowner INTO STRICT evidence_owner
    FROM pg_class
    WHERE oid =
        'public."OwnerRecoveryMutationEvidence"'::regclass;

    SELECT relowner INTO STRICT execution_owner
    FROM pg_class
    WHERE oid =
        'public."OwnerRecoveryExecution"'::regclass;

    IF capture_owner <> guard_owner
       OR capture_owner <> evidence_owner
       OR capture_owner <> execution_owner
    THEN
        RAISE EXCEPTION
            'Recovery evidence ownership requires reconciliation';
    END IF;

    SELECT rolname INTO STRICT capture_role
    FROM pg_roles
    WHERE oid = capture_owner;

    IF EXISTS (
        SELECT FROM pg_auth_members
        WHERE roleid = capture_owner
    ) THEN
        RAISE EXCEPTION
            'Recovery owner membership requires reconciliation';
    END IF;

    -- Permit the protected capture owner to observe only
    -- execution rows belonging to the current transaction.
    EXECUTE format(
        'CREATE POLICY owner_recovery_capture_execution_read
         ON public."OwnerRecoveryExecution"
         FOR SELECT TO %I
         USING (
             current_user = %L
             AND "tenantId" = ''fafo-nation''
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
         )',
        capture_role,
        capture_role
    );

    -- Permit current-transaction evidence inspection.
    EXECUTE format(
        'CREATE POLICY owner_recovery_capture_evidence_read
         ON public."OwnerRecoveryMutationEvidence"
         FOR SELECT TO %I
         USING (
             current_user = %L
             AND "tenantId" = ''fafo-nation''
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
         )',
        capture_role,
        capture_role
    );

    -- Permit only current-transaction evidence insertion.
    -- The existing BEFORE trigger independently stamps
    -- the transaction and validates the execution binding.
    EXECUTE format(
        'CREATE POLICY owner_recovery_capture_evidence_insert
         ON public."OwnerRecoveryMutationEvidence"
         FOR INSERT TO %I
         WITH CHECK (
             current_user = %L
             AND "tenantId" = ''fafo-nation''
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
         )',
        capture_role,
        capture_role
    );
END;
$$;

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
        RAISE EXCEPTION
            'Unexpected evidence table privileges';
    END IF;

    IF (
        SELECT count(*)
        FROM pg_policy
        WHERE polrelid =
            'public."OwnerRecoveryMutationEvidence"'::regclass
          AND polname IN (
              'owner_recovery_capture_evidence_read',
              'owner_recovery_capture_evidence_insert'
          )
    ) <> 2 THEN
        RAISE EXCEPTION 'Evidence policies missing';
    END IF;

    IF EXISTS (
        SELECT FROM pg_policy
        WHERE polrelid =
            'public."OwnerRecoveryMutationEvidence"'::regclass
          AND polcmd IN ('*', 'w', 'd')
    ) THEN
        RAISE EXCEPTION
            'Unexpected evidence mutation policy';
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
