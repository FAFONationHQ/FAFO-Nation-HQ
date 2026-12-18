BEGIN;

-- Correct row-locking policy behavior established in WB27.
-- Remove storefront-specific tenant constants.
-- Bind evidence access to the exact execution and transaction.
-- Preserve immutable execution history and unconditional refusal.

DO $$
DECLARE
    capture_owner oid;
    capture_role text;
BEGIN
    SELECT proowner INTO STRICT capture_owner
    FROM pg_proc
    WHERE oid =
        'public.capture_owner_recovery_mutation()'::regprocedure;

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

    IF EXISTS (
        SELECT FROM pg_class
        WHERE oid IN (
            'public."OwnerRecoveryExecution"'::regclass,
            'public."OwnerRecoveryMutationEvidence"'::regclass
        )
        AND relowner <> capture_owner
    ) THEN
        RAISE EXCEPTION
            'Recovery ownership mismatch';
    END IF;

    EXECUTE format(
        'ALTER POLICY owner_recovery_capture_execution_read
         ON public."OwnerRecoveryExecution"
         TO %I
         USING (
             current_user = %L
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
         )',
        capture_role,
        capture_role
    );

    EXECUTE format(
        'CREATE POLICY owner_recovery_capture_execution_lock
         ON public."OwnerRecoveryExecution"
         FOR UPDATE TO %I
         USING (
             current_user = %L
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
         )
         WITH CHECK (false)',
        capture_role,
        capture_role
    );

    EXECUTE format(
        'ALTER POLICY owner_recovery_capture_evidence_read
         ON public."OwnerRecoveryMutationEvidence"
         TO %I
         USING (
             current_user = %L
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
             AND EXISTS (
                 SELECT 1
                 FROM public."OwnerRecoveryExecution" e
                 WHERE e."tenantId" =
                     "OwnerRecoveryMutationEvidence"."tenantId"
                   AND e."authorizationId" =
                     "OwnerRecoveryMutationEvidence"."authorizationId"
                   AND e."transactionMarker" =
                     "OwnerRecoveryMutationEvidence"."transactionMarker"
                   AND e."operation" = ''REPLACE_CREDENTIAL''
             )
         )',
        capture_role,
        capture_role
    );

    EXECUTE format(
        'ALTER POLICY owner_recovery_capture_evidence_insert
         ON public."OwnerRecoveryMutationEvidence"
         TO %I
         WITH CHECK (
             current_user = %L
             AND "transactionMarker" =
                 pg_current_xact_id_if_assigned()
             AND EXISTS (
                 SELECT 1
                 FROM public."OwnerRecoveryExecution" e
                 WHERE e."tenantId" =
                     "OwnerRecoveryMutationEvidence"."tenantId"
                   AND e."authorizationId" =
                     "OwnerRecoveryMutationEvidence"."authorizationId"
                   AND e."transactionMarker" =
                     "OwnerRecoveryMutationEvidence"."transactionMarker"
                   AND e."operation" = ''REPLACE_CREDENTIAL''
             )
         )',
        capture_role,
        capture_role
    );
END;
$$;

DO $$
BEGIN
    IF (
        SELECT count(*)
        FROM pg_policy
        WHERE polname IN (
            'owner_recovery_capture_execution_read',
            'owner_recovery_capture_execution_lock',
            'owner_recovery_capture_evidence_read',
            'owner_recovery_capture_evidence_insert'
        )
        AND polrelid IN (
            'public."OwnerRecoveryExecution"'::regclass,
            'public."OwnerRecoveryMutationEvidence"'::regclass
        )
    ) <> 4 THEN
        RAISE EXCEPTION 'Recovery policy convergence incomplete';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_policy
        WHERE polrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND polname =
            'owner_recovery_capture_execution_lock'
          AND polcmd = 'w'
          AND pg_get_expr(polwithcheck,polrelid) = 'false'
    ) THEN
        RAISE EXCEPTION 'Bounded locking policy missing';
    END IF;

    IF EXISTS (
        SELECT FROM pg_policy
        WHERE polname IN (
            'owner_recovery_capture_execution_read',
            'owner_recovery_capture_execution_lock',
            'owner_recovery_capture_evidence_read',
            'owner_recovery_capture_evidence_insert'
        )
        AND (
            coalesce(
                pg_get_expr(polqual,polrelid),''
            ) LIKE '%fafo-nation%'
            OR coalesce(
                pg_get_expr(polwithcheck,polrelid),''
            ) LIKE '%fafo-nation%'
        )
    ) THEN
        RAISE EXCEPTION 'Storefront-specific policy remains';
    END IF;

    IF EXISTS (
        SELECT FROM pg_policy
        WHERE polrelid =
            'public."OwnerRecoveryMutationEvidence"'::regclass
          AND polcmd IN ('*','w','d')
    ) THEN
        RAISE EXCEPTION 'Unexpected evidence mutation policy';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname =
            'owner_recovery_execution_immutable'
          AND tgfoid =
            'public.prevent_owner_recovery_history_change()'::regprocedure
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION 'Execution immutability missing';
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
