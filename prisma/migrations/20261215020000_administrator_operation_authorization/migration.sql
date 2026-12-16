-- ENG-02: protected administrator authorization
-- Recovered from verified isolated laboratory schema.
-- No runtime login provisioning or activation.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL check_function_bodies = false;
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.4
-- Dumped by pg_dump version 18.4



--
-- Name: execute_administrator_operation_proof(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.execute_administrator_operation_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
    op jsonb;
    retained public."AdministratorOperationChallenge"%ROWTYPE;
    proof_record public."AdministratorOperationProof"%ROWTYPE;
    previous_grant public."TenantPermissionGrant"%ROWTYPE;
    recorded timestamptz;
    audit_reference text;
    transition_version integer;
    affected bigint;
BEGIN
    op := public.lock_administrator_operation_proof(
        p_proof_id,
        p_secret,
        p_operation_canonical,
        p_session_id
    )::jsonb;

    SELECT p.*
    INTO STRICT proof_record
    FROM public."AdministratorOperationProof" p
    WHERE p."proofId" = p_proof_id;

    SELECT c.*
    INTO STRICT retained
    FROM public."AdministratorOperationChallenge" c
    WHERE c."challenge" = proof_record."challenge";

    audit_reference := 'administrator-proof:' || p_proof_id;

    IF EXISTS (
        SELECT 1
        FROM public."TenantPermissionGrantEvent" e
        WHERE e."tenantId" = op->>1
          AND e."operationId" = op->>6
    ) THEN
        RAISE EXCEPTION 'Operation already recorded';
    END IF;

    recorded := date_trunc(
        'milliseconds',clock_timestamp()
    );

    IF recorded < proof_record."issuedAt"
       OR recorded >= proof_record."expiresAt"
    THEN
        RAISE EXCEPTION 'Execution proof expired';
    END IF;

    -- Defer only the existing grant-to-audit constraint
    -- while the exact permission transition and its event
    -- are being written within this transaction.

    SET CONSTRAINTS public.tenant_permission_require_event DEFERRED;
    SET CONSTRAINTS public.administrator_proof_require_consumption DEFERRED;

    IF op->>7 = 'ISSUE' THEN

        IF EXISTS (
            SELECT 1
            FROM public."TenantPermissionGrant" g
            WHERE g."tenantId" = op->>1
              AND g."id" = op->>5
        ) THEN
            RAISE EXCEPTION 'Grant already exists';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public."TenantPermissionGrant" g
            WHERE g."tenantId" = op->>1
              AND g."memberId" = op->>2
              AND g."membershipId" = op->>3
              AND g."permission" = op->>4
              AND g."state" = 'ACTIVE'
        ) THEN
            RAISE EXCEPTION 'Active permission scope exists';
        END IF;

        INSERT INTO public."TenantPermissionGrant" (
            "tenantId","id","memberId","membershipId",
            "permission","state","version",
            "issuedAt","issuanceReference"
        )
        VALUES (
            op->>1,op->>5,op->>2,op->>3,
            op->>4,'ACTIVE',0,
            recorded AT TIME ZONE 'UTC',
            audit_reference
        );

        transition_version := 0;

    ELSIF op->>7 = 'REVOKE' THEN

        SELECT g.*
        INTO previous_grant
        FROM public."TenantPermissionGrant" g
        WHERE g."tenantId" = op->>1
          AND g."id" = op->>5
        FOR UPDATE;

        IF NOT FOUND
           OR previous_grant."memberId" <> op->>2
           OR previous_grant."membershipId" <> op->>3
           OR previous_grant."permission" <> op->>4
           OR previous_grant."state" <> 'ACTIVE'
           OR previous_grant."version" <> 0
           OR previous_grant."revokedAt" IS NOT NULL
           OR previous_grant."revocationReference" IS NOT NULL
           OR recorded AT TIME ZONE 'UTC' <
              previous_grant."issuedAt"
        THEN
            RAISE EXCEPTION 'Current target grant unavailable';
        END IF;

        IF (
            SELECT count(*)
            FROM public."TenantPermissionGrantEvent" e
            WHERE e."tenantId" = op->>1
              AND e."grantId" = op->>5
        ) <> 1
        OR NOT EXISTS (
            SELECT 1
            FROM public."TenantPermissionGrantEvent" e
            WHERE e."tenantId" = op->>1
              AND e."grantId" = op->>5
              AND e."version" = 0
              AND e."action" = 'ISSUE'
              AND e."recordedAt" =
                  previous_grant."issuedAt"
              AND e."evidenceReference" =
                  previous_grant."issuanceReference"
              AND e."authorityReference" ~
                  '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
              AND e."transactionMarker" ~ '^[0-9]+$'
        ) THEN
            RAISE EXCEPTION 'Current target grant history invalid';
        END IF;

        UPDATE public."TenantPermissionGrant" g
        SET "state" = 'REVOKED',
            "version" = 1,
            "revokedAt" = recorded AT TIME ZONE 'UTC',
            "revocationReference" = audit_reference
        WHERE g."tenantId" = op->>1
          AND g."id" = op->>5
          AND g."memberId" = op->>2
          AND g."membershipId" = op->>3
          AND g."permission" = op->>4
          AND g."state" = 'ACTIVE'
          AND g."version" = 0;

        GET DIAGNOSTICS affected = ROW_COUNT;

        IF affected <> 1 THEN
            RAISE EXCEPTION 'Target permission transition failed';
        END IF;

        transition_version := 1;

    ELSE
        RAISE EXCEPTION 'Invalid execution operation';
    END IF;

    INSERT INTO public."TenantPermissionGrantEvent" (
        "tenantId","grantId","version","action",
        "operationId","subjectId","evidenceReference",
        "authorityReference","recordedAt"
    )
    VALUES (
        op->>1,op->>5,transition_version,op->>7,
        op->>6,retained."memberId",audit_reference,
        retained."administratorGrantId",
        recorded AT TIME ZONE 'UTC'
    );

    -- Require the historical same-transaction audit evidence
    -- before proceeding to proof consumption.

    SET CONSTRAINTS public.tenant_permission_require_event IMMEDIATE;

    -- Revalidate the proof and authority after mutation and
    -- audit insertion, immediately before proof consumption.

    PERFORM public.lock_administrator_operation_proof(
        p_proof_id,
        p_secret,
        p_operation_canonical,
        p_session_id
    );

    UPDATE public."AdministratorOperationProof" p
    SET "consumedAt" = clock_timestamp()
    WHERE p."proofId" = p_proof_id
      AND p."consumedAt" IS NULL;

    GET DIAGNOSTICS affected = ROW_COUNT;

    IF affected <> 1 THEN
        RAISE EXCEPTION 'Atomic proof consumption failed';
    END IF;

    -- Enforce the reciprocal proof-audit relationship before
    -- returning an uncommitted execution receipt.

    SET CONSTRAINTS public.administrator_proof_require_consumption IMMEDIATE;

    -- A receipt from inside this function is not evidence
    -- that the enclosing transaction has committed.

    RETURN jsonb_build_object(
        'status','APPLIED_UNCOMMITTED',
        'tenantId',op->>1,
        'grantId',op->>5,
        'operationId',op->>6,
        'action',op->>7,
        'version',transition_version,
        'proofId',p_proof_id,
        'recordedAt',to_char(
            recorded AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        )
    );
END
$_$;


--
-- Name: guard_administrator_credential_anchor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_administrator_credential_anchor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Credential anchor history is immutable';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."version" <> 0
           OR NEW."revokedAt" IS NOT NULL
           OR NEW."revocationReference" IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid initial anchor state';
        END IF;

        -- Consistency check only.
        -- This does not independently establish enrollment trust.
        PERFORM 1
        FROM public."FounderWebAuthnCredential" c
        JOIN public."AuthenticationIdentity" i
            ON i."id" = c."identityId"
        JOIN public."TenantMembership" m
            ON m."id" = c."membershipId"
            AND m."memberId" = c."memberId"
            AND m."tenantId" = c."tenantId"
        JOIN public."User" u
            ON u."id" = c."memberId"
        JOIN public."Tenant" t
            ON t."id" = c."tenantId"
        WHERE c."id" = NEW."credentialId"
            AND c."tenantId" = NEW."tenantId"
            AND c."identityId" = NEW."identityId"
            AND c."memberId" = NEW."memberId"
            AND c."membershipId" = NEW."membershipId"
            AND c."revokedAt" IS NULL
            AND i."memberId" = NEW."memberId"
            AND i."status" = 'ACTIVE'
            AND i."revokedAt" IS NULL
            AND i."revocationReason" IS NULL
            AND m."status" = 'ACTIVE'
            AND m."suspensionEffectiveAt" IS NULL
            AND m."suspensionReason" IS NULL
            AND u."status" = 'ACTIVE'
            AND u."suspensionEffectiveAt" IS NULL
            AND u."suspensionReason" IS NULL
            AND t."status" = 'ACTIVE'
            AND t."suspensionEffectiveAt" IS NULL
            AND t."suspensionReason" IS NULL
            AND pg_catalog.encode(
                pg_catalog.sha256(c."publicKey"), 'hex'
            ) = NEW."publicKeySha256"
        FOR SHARE OF c, i, m, u, t;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Credential anchor scope mismatch';
        END IF;

        NEW."establishedAt" := pg_catalog.clock_timestamp();

        RETURN NEW;
    END IF;

    IF OLD."revokedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Revoked credential anchors cannot change';
    END IF;

    IF ROW(
        NEW."tenantId",
        NEW."credentialId",
        NEW."identityId",
        NEW."memberId",
        NEW."membershipId",
        NEW."publicKeySha256",
        NEW."establishedAt",
        NEW."enrollmentReference"
    ) IS DISTINCT FROM ROW(
        OLD."tenantId",
        OLD."credentialId",
        OLD."identityId",
        OLD."memberId",
        OLD."membershipId",
        OLD."publicKeySha256",
        OLD."establishedAt",
        OLD."enrollmentReference"
    ) THEN
        RAISE EXCEPTION 'Credential anchor identity is immutable';
    END IF;

    IF NEW."version" = 1
       AND NEW."revokedAt" IS NOT NULL THEN

        IF NEW."trustedCounter" <> OLD."trustedCounter"
           OR NEW."revocationReference" IS NULL THEN
            RAISE EXCEPTION 'Invalid anchor revocation';
        END IF;

        NEW."revokedAt" := pg_catalog.clock_timestamp();

        RETURN NEW;
    END IF;

    IF NEW."version" <> OLD."version"
       OR NEW."revokedAt" IS NOT NULL
       OR NEW."revocationReference" IS NOT NULL THEN
        RAISE EXCEPTION 'Invalid anchor transition';
    END IF;

    IF NEW."trustedCounter" <= OLD."trustedCounter"
       AND NOT (
           NEW."trustedCounter" = 0
           AND OLD."trustedCounter" = 0
       ) THEN
        RAISE EXCEPTION 'Authenticator counter must advance';
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: guard_administrator_operation_challenge(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_administrator_operation_challenge() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
    observed_at TIMESTAMPTZ;
    operation_snapshot jsonb;
    context_snapshot jsonb;
    canonical_challenge text;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Challenge history cannot be deleted';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."consumedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Challenge must begin unconsumed';
        END IF;
    ELSE
        IF OLD."consumedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'Challenge already consumed';
        END IF;

        IF NEW."consumedAt" IS NULL THEN
            RAISE EXCEPTION 'Only challenge consumption is permitted';
        END IF;

        IF (
            pg_catalog.to_jsonb(NEW) - 'consumedAt'
        ) IS DISTINCT FROM (
            pg_catalog.to_jsonb(OLD) - 'consumedAt'
        ) THEN
            RAISE EXCEPTION 'Challenge binding is immutable';
        END IF;
    END IF;

    -- Revalidate current independent credential and
    -- durable administrator permission prerequisites.
    PERFORM 1
    FROM public."AdministratorCredentialAnchor" a
    JOIN public."FounderWebAuthnCredential" c
        ON c."id" = a."credentialId"
    JOIN public."AuthenticationIdentity" i
        ON i."id" = a."identityId"
    JOIN public."TenantMembership" m
        ON m."id" = a."membershipId"
        AND m."memberId" = a."memberId"
        AND m."tenantId" = a."tenantId"
    JOIN public."User" u
        ON u."id" = a."memberId"
    JOIN public."Tenant" t
        ON t."id" = a."tenantId"
    JOIN public."TenantPermissionGrant" g
        ON g."tenantId" = a."tenantId"
        AND g."id" = NEW."administratorGrantId"
        AND g."memberId" = a."memberId"
        AND g."membershipId" = a."membershipId"
    WHERE a."tenantId" = NEW."tenantId"
        AND a."credentialId" = NEW."credentialId"
        AND a."identityId" = NEW."identityId"
        AND a."memberId" = NEW."memberId"
        AND a."membershipId" = NEW."membershipId"
        AND a."version" = NEW."credentialAnchorVersion"
        AND a."publicKeySha256" = NEW."publicKeySha256"
        AND a."trustedCounter" = NEW."trustedCounter"
        AND a."revokedAt" IS NULL
        AND c."identityId" = a."identityId"
        AND c."memberId" = a."memberId"
        AND c."membershipId" = a."membershipId"
        AND c."tenantId" = a."tenantId"
        AND c."revokedAt" IS NULL
        AND pg_catalog.encode(
            pg_catalog.sha256(c."publicKey"), 'hex'
        ) = a."publicKeySha256"
        AND i."memberId" = a."memberId"
        AND i."status" = 'ACTIVE'
        AND i."revokedAt" IS NULL
        AND i."revocationReason" IS NULL
        AND m."status" = 'ACTIVE'
        AND m."suspensionEffectiveAt" IS NULL
        AND m."suspensionReason" IS NULL
        AND u."status" = 'ACTIVE'
        AND u."suspensionEffectiveAt" IS NULL
        AND u."suspensionReason" IS NULL
        AND t."status" = 'ACTIVE'
        AND t."suspensionEffectiveAt" IS NULL
        AND t."suspensionReason" IS NULL
        AND g."permission" = 'permission.manage'
        AND g."state" = 'ACTIVE'
        AND g."version" = NEW."administratorGrantVersion"
        AND g."revokedAt" IS NULL
        AND g."revocationReference" IS NULL
        AND g."issuedAt" =
            NEW."permissionEffectiveAt" AT TIME ZONE 'UTC'
    FOR SHARE OF a, c, i, m, u, t, g;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Current administrator prerequisites unavailable';
    END IF;

    observed_at := pg_catalog.date_trunc(
        'milliseconds',
        pg_catalog.clock_timestamp()
    );

    IF TG_OP = 'INSERT' THEN
        -- Original evidence is preserved exactly as supplied by
        -- independently trusted server composition.

        IF pg_catalog.octet_length(NEW."operationCanonical")
            NOT BETWEEN 1 AND 8192
           OR pg_catalog.octet_length(NEW."contextCanonical")
            NOT BETWEEN 1 AND 16384 THEN
            RAISE EXCEPTION 'Canonical evidence size invalid';
        END IF;

        IF pg_catalog.encode(
            pg_catalog.sha256(
                pg_catalog.convert_to(NEW."operationCanonical",'UTF8')
            ),'hex'
        ) IS DISTINCT FROM NEW."operationFingerprint" THEN
            RAISE EXCEPTION 'Canonical operation fingerprint mismatch';
        END IF;

        IF pg_catalog.encode(
            pg_catalog.sha256(
                pg_catalog.convert_to(NEW."contextCanonical",'UTF8')
            ),'hex'
        ) IS DISTINCT FROM NEW."contextFingerprint" THEN
            RAISE EXCEPTION 'Canonical context fingerprint mismatch';
        END IF;

        operation_snapshot := NEW."operationCanonical"::jsonb;
        context_snapshot := NEW."contextCanonical"::jsonb;

        IF pg_catalog.jsonb_typeof(operation_snapshot) <> 'array'
           OR pg_catalog.jsonb_typeof(context_snapshot) <> 'array' THEN
            RAISE EXCEPTION 'Canonical evidence shape invalid';
        END IF;

        IF pg_catalog.jsonb_array_length(operation_snapshot) <> 9
           OR pg_catalog.jsonb_array_length(context_snapshot) <> 27 THEN
            RAISE EXCEPTION 'Canonical evidence field count invalid';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.generate_series(0,7) AS fields(idx)
            WHERE pg_catalog.jsonb_typeof(operation_snapshot -> idx)
                IS DISTINCT FROM 'string'
        ) OR EXISTS (
            SELECT 1
            FROM pg_catalog.generate_series(0,26) AS fields(idx)
            WHERE idx NOT IN (1,12,20,22)
            AND pg_catalog.jsonb_typeof(context_snapshot -> idx)
                IS DISTINCT FROM 'string'
        ) THEN
            RAISE EXCEPTION 'Canonical evidence field types invalid';
        END IF;

        IF operation_snapshot ->> 0
                IS DISTINCT FROM 'nrdc-administrator-operation-v1'
           OR operation_snapshot ->> 1
                IS DISTINCT FROM NEW."tenantId"
           OR context_snapshot ->> 0
                IS DISTINCT FROM 'nrdc-administrator-context-v1'
           OR context_snapshot -> 1
                IS DISTINCT FROM pg_catalog.to_jsonb(NEW."policyVersion")
           OR context_snapshot ->> 2
                IS DISTINCT FROM NEW."operationFingerprint"
           OR context_snapshot ->> 3
                IS DISTINCT FROM NEW."tenantId"
           OR context_snapshot ->> 4
                IS DISTINCT FROM NEW."identityId"
           OR context_snapshot ->> 5
                IS DISTINCT FROM NEW."memberId"
           OR context_snapshot ->> 6
                IS DISTINCT FROM NEW."membershipId"
           OR context_snapshot ->> 7
                IS DISTINCT FROM 'permission.manage'
           OR context_snapshot ->> 10
                IS DISTINCT FROM NEW."sessionId"
           OR context_snapshot ->> 21
                IS DISTINCT FROM NEW."administratorGrantId"
           OR context_snapshot -> 22
                IS DISTINCT FROM pg_catalog.to_jsonb(
                    NEW."administratorGrantVersion"
                ) THEN
            RAISE EXCEPTION 'Canonical context scope mismatch';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.unnest(ARRAY[11,13,19]) AS fields(idx)
            WHERE (context_snapshot ->> idx) !~
                '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
        ) OR (context_snapshot ->> 14) !~ '^[a-f0-9]{64}$' THEN
            RAISE EXCEPTION 'Canonical evidence reference invalid';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM pg_catalog.unnest(ARRAY[12,20]) AS fields(idx)
            WHERE pg_catalog.jsonb_typeof(context_snapshot -> idx)
                    IS DISTINCT FROM 'number'
               OR (context_snapshot ->> idx) !~ '^[0-9]+$'
               OR (context_snapshot ->> idx)::numeric
                    > 9007199254740991
        ) THEN
            RAISE EXCEPTION 'Canonical authority version invalid';
        END IF;

        IF (context_snapshot ->> 15)::timestamptz
                IS DISTINCT FROM NEW."sessionEvaluatedAt"
           OR (context_snapshot ->> 16)::timestamptz
                IS DISTINCT FROM NEW."sessionAuthenticatedAt"
           OR (context_snapshot ->> 17)::timestamptz
                IS DISTINCT FROM NEW."sessionVerifiedAt"
           OR (context_snapshot ->> 18)::timestamptz
                IS DISTINCT FROM NEW."sessionFreshUntil"
           OR (context_snapshot ->> 23)::timestamptz
                IS DISTINCT FROM NEW."permissionEffectiveAt"
           OR (context_snapshot ->> 24)::timestamptz
                IS DISTINCT FROM NEW."permissionEvaluatedAt"
           OR (context_snapshot ->> 25)::timestamptz
                IS DISTINCT FROM NEW."permissionFreshUntil"
           OR (context_snapshot ->> 26)::timestamptz
                IS DISTINCT FROM NEW."evidenceEvaluatedAt" THEN
            RAISE EXCEPTION 'Canonical context chronology mismatch';
        END IF;

        PERFORM 1
        FROM public."AuthenticationIdentity" i
        WHERE i."id" = NEW."identityId"
          AND i."provider" = context_snapshot ->> 8
          AND i."providerSubject" = context_snapshot ->> 9
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Canonical provider identity mismatch';
        END IF;

        -- The challenge's constituent identifiers and digests
        -- use the existing version-one canonical field order.

        SELECT '[' ||
            pg_catalog.string_agg(
                field.value::text, ',' ORDER BY field.ordinality
            ) || ']'
        INTO canonical_challenge
        FROM pg_catalog.json_array_elements(
            pg_catalog.json_build_array(
                'nrdc-administrator-operation-challenge-v1',
                NEW."policyVersion",
                NEW."nonce",
                NEW."operationFingerprint",
                NEW."contextFingerprint",
                NEW."tenantId",
                NEW."identityId",
                NEW."memberId",
                NEW."membershipId",
                NEW."credentialId",
                NEW."publicKeySha256",
                NEW."credentialAnchorVersion"
            )
        ) WITH ORDINALITY AS field(value,ordinality);

        IF pg_catalog.translate(
            pg_catalog.rtrim(
                pg_catalog.encode(
                    pg_catalog.sha256(
                        pg_catalog.convert_to(canonical_challenge,'UTF8')
                    ),'base64'
                ),'='
            ),'+/','-_'
        ) IS DISTINCT FROM NEW."challenge" THEN
            RAISE EXCEPTION 'Canonical challenge binding mismatch';
        END IF;

        NEW."issuedAt" := observed_at;

        NEW."expiresAt" := LEAST(
            observed_at + INTERVAL '30 seconds',
            NEW."sessionFreshUntil",
            NEW."permissionFreshUntil",
            NEW."sessionAuthenticatedAt" + INTERVAL '300 seconds',
            NEW."sessionVerifiedAt" + INTERVAL '30 seconds',
            NEW."permissionEvaluatedAt" + INTERVAL '30 seconds'
        );

        IF NEW."expiresAt" <= observed_at THEN
            RAISE EXCEPTION 'Challenge lifetime exhausted';
        END IF;

        RETURN NEW;
    END IF;

    IF observed_at < OLD."issuedAt"
       OR observed_at >= OLD."expiresAt" THEN
        RAISE EXCEPTION 'Challenge is not currently usable';
    END IF;

    NEW."consumedAt" := observed_at;

    RETURN NEW;
END;
$_$;


--
-- Name: guard_administrator_operation_proof(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_administrator_operation_proof() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
    challenge_record
        public."AdministratorOperationChallenge"%ROWTYPE;

    observed_at TIMESTAMPTZ;
    current_marker TEXT;
BEGIN
    -- Until atomic execution integration is implemented,
    -- proof records cannot be updated or consumed.

    IF TG_OP = 'UPDATE' THEN
        IF OLD."consumedAt" IS NOT NULL
           OR NEW."consumedAt" IS NULL
           OR (to_jsonb(NEW) - 'consumedAt')
              IS DISTINCT FROM
              (to_jsonb(OLD) - 'consumedAt')
        THEN
            RAISE EXCEPTION 'Proof history is immutable';
        END IF;

        SELECT c.*
        INTO challenge_record
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" = OLD."challenge"
        FOR SHARE;

        IF NOT FOUND
           OR challenge_record."consumedAt" IS NULL
           OR challenge_record."tenantId" <> 'fafo-nation'
           OR challenge_record."operationCanonical"
              IS DISTINCT FROM OLD."operationCanonical"
           OR challenge_record."operationFingerprint"
              IS DISTINCT FROM OLD."operationFingerprint"
           OR challenge_record."consumptionTransactionMarker"
              IS DISTINCT FROM OLD."issuanceTransactionMarker"
        THEN
            RAISE EXCEPTION 'Proof history is immutable';
        END IF;

        -- Consumption requires the exact permission transition
        -- and matching immutable audit event in this transaction.
        -- A standalone proof-consumption operation is forbidden.

        PERFORM 1
        FROM public."TenantPermissionGrantEvent" e
        JOIN public."TenantPermissionGrant" g
          ON g."tenantId" = e."tenantId"
         AND g."id" = e."grantId"
         AND g."version" = e."version"
        WHERE e."tenantId" = challenge_record."tenantId"
          AND e."grantId" =
              (OLD."operationCanonical"::jsonb)->>5
          AND e."operationId" =
              (OLD."operationCanonical"::jsonb)->>6
          AND e."action" =
              (OLD."operationCanonical"::jsonb)->>7
          AND e."subjectId" = challenge_record."memberId"
          AND e."authorityReference" =
              challenge_record."administratorGrantId"
          AND e."evidenceReference" =
              'administrator-proof:' || OLD."proofId"
          AND e."transactionMarker" =
              pg_current_xact_id()::text
          AND g."memberId" =
              (OLD."operationCanonical"::jsonb)->>2
          AND g."membershipId" =
              (OLD."operationCanonical"::jsonb)->>3
          AND g."permission" =
              (OLD."operationCanonical"::jsonb)->>4
          AND g."permission" NOT IN (
              'permission.manage','system.administer'
          )
          AND (
              (
                  e."action" = 'ISSUE'
                  AND e."version" = 0
                  AND g."state" = 'ACTIVE'
                  AND e."recordedAt" = g."issuedAt"
                  AND e."evidenceReference" =
                      g."issuanceReference"
              )
              OR
              (
                  e."action" = 'REVOKE'
                  AND e."version" = 1
                  AND g."state" = 'REVOKED'
                  AND e."recordedAt" = g."revokedAt"
                  AND e."evidenceReference" =
                      g."revocationReference"
              )
          )
          AND e."recordedAt" AT TIME ZONE 'UTC' >=
              OLD."issuedAt"
          AND e."recordedAt" AT TIME ZONE 'UTC' <
              OLD."expiresAt"
        FOR SHARE OF g;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Proof history is immutable';
        END IF;

        observed_at := date_trunc(
            'milliseconds',clock_timestamp()
        );

        IF observed_at < OLD."issuedAt"
           OR observed_at >= OLD."expiresAt"
           OR observed_at >= challenge_record."expiresAt"
        THEN
            RAISE EXCEPTION 'Execution proof expired';
        END IF;

        NEW."consumedAt" := observed_at;

        RETURN NEW;
    END IF;

    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Proof history is immutable';
    END IF;

    IF NEW."consumedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Proof must begin unconsumed';
    END IF;

    current_marker :=
        pg_catalog.pg_current_xact_id()::text;

    SELECT *
    INTO challenge_record
    FROM public."AdministratorOperationChallenge"
    WHERE "challenge" = NEW."challenge"
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Authorization challenge unavailable';
    END IF;

    IF challenge_record."consumedAt" IS NULL
       OR challenge_record."consumptionTransactionMarker"
          IS DISTINCT FROM current_marker THEN

        RAISE EXCEPTION
            'Proof requires same-transaction challenge consumption';
    END IF;

    IF NEW."operationFingerprint" IS DISTINCT FROM
        challenge_record."operationFingerprint"
       OR NEW."policyVersion" IS DISTINCT FROM
        challenge_record."policyVersion" THEN

        RAISE EXCEPTION 'Authorization proof binding mismatch';
    END IF;

    IF NEW."operationCanonical" IS DISTINCT FROM
        challenge_record."operationCanonical" THEN
        RAISE EXCEPTION 'Retained canonical operation mismatch';
    END IF;

    -- Independently maintained counter must have advanced,
    -- except for supported zero-counter authenticators.

    IF NEW."verifiedCounter" <=
        challenge_record."trustedCounter"
       AND NOT (
           NEW."verifiedCounter" = 0
           AND challenge_record."trustedCounter" = 0
       ) THEN

        RAISE EXCEPTION 'Invalid proof counter progression';
    END IF;

    PERFORM 1
    FROM public."AdministratorCredentialAnchor" a
    WHERE a."tenantId" = challenge_record."tenantId"
        AND a."credentialId" = challenge_record."credentialId"
        AND a."identityId" = challenge_record."identityId"
        AND a."memberId" = challenge_record."memberId"
        AND a."membershipId" = challenge_record."membershipId"
        AND a."version" =
            challenge_record."credentialAnchorVersion"
        AND a."publicKeySha256" =
            challenge_record."publicKeySha256"
        AND a."trustedCounter" = NEW."verifiedCounter"
        AND a."revokedAt" IS NULL
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Independent credential authority unavailable';
    END IF;

    observed_at := pg_catalog.date_trunc(
        'milliseconds',
        pg_catalog.clock_timestamp()
    );

    IF observed_at < challenge_record."consumedAt"
       OR observed_at >= challenge_record."expiresAt" THEN

        RAISE EXCEPTION 'Authorization challenge expired';
    END IF;

    NEW."issuedAt" := observed_at;

    -- A trusted issuer may shorten, never extend, proof lifetime.
    IF NEW."expiresAt" IS NULL
       OR NOT pg_catalog.isfinite(NEW."expiresAt")
       OR NEW."expiresAt" <= observed_at THEN
        RAISE EXCEPTION 'Requested proof expiry unavailable';
    END IF;

    NEW."expiresAt" := LEAST(
        NEW."expiresAt",
        observed_at + INTERVAL '30 seconds',
        challenge_record."expiresAt"
    );

    NEW."issuanceTransactionMarker" := current_marker;

    RETURN NEW;
END;
$$;


--
-- Name: lock_administrator_operation_proof(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_administrator_operation_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
    proof_record public."AdministratorOperationProof"%ROWTYPE;
    retained public."AdministratorOperationChallenge"%ROWTYPE;
    operation_snapshot jsonb;
    context_snapshot jsonb;
    observed timestamptz;
    field_index integer;
BEGIN
    IF p_proof_id IS NULL
       OR p_proof_id !~ '^[a-f0-9]{64}$'
       OR p_secret IS NULL
       OR p_secret !~ '^[A-Za-z0-9_-]{43}$'
       OR p_operation_canonical IS NULL
       OR octet_length(p_operation_canonical) NOT BETWEEN 1 AND 8192
       OR p_session_id IS NULL
       OR p_session_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    THEN
        RAISE EXCEPTION 'Invalid proof request';
    END IF;

    SELECT p.*
    INTO proof_record
    FROM public."AdministratorOperationProof" p
    WHERE p."proofId" = p_proof_id
    FOR UPDATE;

    IF NOT FOUND
       OR proof_record."consumedAt" IS NOT NULL
       OR proof_record."secretDigest" IS DISTINCT FROM
           encode(sha256(convert_to(p_secret,'UTF8')),'hex')
    THEN
        RAISE EXCEPTION 'Authorization proof unavailable';
    END IF;

    IF proof_record."operationCanonical"
           IS DISTINCT FROM p_operation_canonical
       OR proof_record."operationFingerprint"
           IS DISTINCT FROM
           encode(sha256(convert_to(p_operation_canonical,'UTF8')),'hex')
    THEN
        RAISE EXCEPTION 'Execution operation binding mismatch';
    END IF;

    SELECT c.*
    INTO retained
    FROM public."AdministratorOperationChallenge" c
    WHERE c."challenge" = proof_record."challenge"
    FOR SHARE;

    IF NOT FOUND
       OR retained."tenantId" <> 'fafo-nation'
       OR retained."consumedAt" IS NULL
       OR retained."sessionId" IS DISTINCT FROM p_session_id
       OR retained."operationCanonical"
           IS DISTINCT FROM proof_record."operationCanonical"
       OR retained."operationFingerprint"
           IS DISTINCT FROM proof_record."operationFingerprint"
       OR retained."consumptionTransactionMarker"
           IS DISTINCT FROM proof_record."issuanceTransactionMarker"
       OR retained."policyVersion" <> 1
       OR proof_record."policyVersion" <> 1
    THEN
        RAISE EXCEPTION 'Execution context binding mismatch';
    END IF;

    observed := date_trunc('milliseconds',clock_timestamp());

    IF observed < proof_record."issuedAt"
       OR observed >= proof_record."expiresAt"
       OR observed >= retained."expiresAt"
    THEN
        RAISE EXCEPTION 'Execution proof expired';
    END IF;

    operation_snapshot := proof_record."operationCanonical"::jsonb;
    context_snapshot := retained."contextCanonical"::jsonb;

    IF jsonb_typeof(operation_snapshot) <> 'array'
       OR jsonb_array_length(operation_snapshot) <> 9
       OR operation_snapshot->>0 <> 'nrdc-administrator-operation-v1'
       OR operation_snapshot->>1 <> 'fafo-nation'
    THEN
        RAISE EXCEPTION 'Invalid execution operation';
    END IF;

    FOR field_index IN 0..7 LOOP
        IF jsonb_typeof(operation_snapshot->field_index)
               IS DISTINCT FROM 'string'
           OR btrim(operation_snapshot->>field_index) = ''
           OR btrim(operation_snapshot->>field_index)
               <> operation_snapshot->>field_index
        THEN
            RAISE EXCEPTION 'Invalid execution operation';
        END IF;
    END LOOP;

    IF operation_snapshot->>5 !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
       OR operation_snapshot->>6 !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
       OR NOT (
           (operation_snapshot->>7 = 'ISSUE'
            AND operation_snapshot->8 = 'null'::jsonb)
           OR
           (operation_snapshot->>7 = 'REVOKE'
            AND jsonb_typeof(operation_snapshot->8) = 'number'
            AND operation_snapshot->>8 = '0')
       )
    THEN
        RAISE EXCEPTION 'Invalid execution operation';
    END IF;

    -- Preserve the existing permission vocabulary and
    -- explicitly prohibit protected administrative delegation.

    IF operation_snapshot->>4 NOT IN (
        'member.profile.read-self',
        'member.profile.write-self',
        'member.preferences.write-self',
        'deployment.review',
        'deployment.publish',
        'media.publish',
        'community.moderate',
        'custom-shop.operate',
        'catalog.operate',
        'order.view',
        'refund.propose',
        'refund.execute',
        'cares.publish',
        'audit.view'
    ) THEN
        RAISE EXCEPTION 'Restricted execution permission';
    END IF;

    -- Reuse the established durable authority lock contract,
    -- including exact original administrator grant history.

    PERFORM 1
    FROM public."AdministratorCredentialAnchor" a
    JOIN public."FounderWebAuthnCredential" c
      ON c."id" = a."credentialId"
    JOIN public."AuthenticationIdentity" i
      ON i."id" = a."identityId"
    JOIN public."TenantMembership" m
      ON m."id" = a."membershipId"
     AND m."memberId" = a."memberId"
     AND m."tenantId" = a."tenantId"
    JOIN public."User" u ON u."id" = a."memberId"
    JOIN public."Tenant" t ON t."id" = a."tenantId"
    JOIN public."TenantPermissionGrant" g
      ON g."tenantId" = a."tenantId"
     AND g."id" = retained."administratorGrantId"
     AND g."memberId" = a."memberId"
     AND g."membershipId" = a."membershipId"
    JOIN public."TenantPermissionGrantEvent" e
      ON e."tenantId" = g."tenantId"
     AND e."grantId" = g."id"
     AND e."version" = 0
    WHERE a."tenantId" = retained."tenantId"
      AND a."credentialId" = retained."credentialId"
      AND a."identityId" = retained."identityId"
      AND a."memberId" = retained."memberId"
      AND a."membershipId" = retained."membershipId"
      AND a."version" = retained."credentialAnchorVersion"
      AND a."publicKeySha256" = retained."publicKeySha256"
      AND a."trustedCounter" = proof_record."verifiedCounter"
      AND a."revokedAt" IS NULL
      AND c."identityId" = a."identityId"
      AND c."memberId" = a."memberId"
      AND c."membershipId" = a."membershipId"
      AND c."tenantId" = a."tenantId"
      AND c."revokedAt" IS NULL
      AND encode(sha256(c."publicKey"),'hex') = a."publicKeySha256"
      AND i."memberId" = a."memberId"
      AND i."provider" = context_snapshot->>8
      AND i."providerSubject" = context_snapshot->>9
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."status" = 'ACTIVE'
      AND u."suspensionEffectiveAt" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."status" = 'ACTIVE'
      AND t."suspensionEffectiveAt" IS NULL
      AND t."suspensionReason" IS NULL
      AND g."permission" = 'permission.manage'
      AND g."state" = 'ACTIVE'
      AND g."version" = retained."administratorGrantVersion"
      AND g."revokedAt" IS NULL
      AND g."revocationReference" IS NULL
      AND g."issuedAt" =
          retained."permissionEffectiveAt" AT TIME ZONE 'UTC'
      AND e."action" = 'ISSUE'
      AND e."recordedAt" = g."issuedAt"
      AND e."evidenceReference" = g."issuanceReference"
      AND e."authorityReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
      AND e."operationId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
      AND length(e."subjectId") > 0
      AND e."subjectId" = btrim(e."subjectId")
      AND e."transactionMarker" ~ '^[0-9]+$'
      AND (
          SELECT count(*)
          FROM public."TenantPermissionGrantEvent" h
          WHERE h."tenantId" = g."tenantId"
            AND h."grantId" = g."id"
      ) = 1
    FOR SHARE OF a,c,i,m,u,t,g;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Current execution authority unavailable';
    END IF;

    -- Preserve exact target membership scope.

    PERFORM 1
    FROM public."TenantMembership" target
    WHERE target."tenantId" = operation_snapshot->>1
      AND target."memberId" = operation_snapshot->>2
      AND target."id" = operation_snapshot->>3
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Execution target scope unavailable';
    END IF;

    -- Recheck the clock after all potentially blocking locks.

    observed := date_trunc('milliseconds',clock_timestamp());

    IF observed < proof_record."issuedAt"
       OR observed >= proof_record."expiresAt"
       OR observed >= retained."expiresAt"
    THEN
        RAISE EXCEPTION 'Execution proof expired';
    END IF;

    RETURN proof_record."operationCanonical";
END
$_$;


--
-- Name: mark_administrator_challenge_consumption(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_administrator_challenge_consumption() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW."consumptionTransactionMarker" := NULL;
        RETURN NEW;
    END IF;

    IF OLD."consumedAt" IS NOT NULL
       OR NEW."consumedAt" IS NULL THEN
        RAISE EXCEPTION 'Invalid challenge consumption marker';
    END IF;

    NEW."consumptionTransactionMarker" :=
        pg_catalog.pg_current_xact_id()::text;

    RETURN NEW;
END;
$$;


--
-- Name: observe_administrator_execution_proof(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.observe_administrator_execution_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
    p public."AdministratorOperationProof"%ROWTYPE;
    c public."AdministratorOperationChallenge"%ROWTYPE;
    observed timestamptz;
BEGIN
    IF p_proof_id IS NULL
       OR p_proof_id !~ '^[a-f0-9]{64}$'
       OR p_secret IS NULL
       OR p_secret !~ '^[A-Za-z0-9_-]{43}$'
       OR p_operation_canonical IS NULL
       OR octet_length(p_operation_canonical)
          NOT BETWEEN 1 AND 8192
       OR p_session_id IS NULL
       OR p_session_id !~
          '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    THEN
        RAISE EXCEPTION 'Protected proof observation unavailable';
    END IF;

    SELECT proof.*
    INTO p
    FROM public."AdministratorOperationProof" proof
    WHERE proof."proofId" = p_proof_id
      AND proof."secretDigest" =
          encode(sha256(convert_to(p_secret,'UTF8')),'hex')
      AND proof."operationCanonical" = p_operation_canonical
      AND proof."operationFingerprint" =
          encode(
              sha256(convert_to(p_operation_canonical,'UTF8')),
              'hex'
          )
      AND proof."consumedAt" IS NULL
      AND proof."policyVersion" = 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Protected proof observation unavailable';
    END IF;

    SELECT challenge.*
    INTO c
    FROM public."AdministratorOperationChallenge" challenge
    WHERE challenge."challenge" = p."challenge"
      AND challenge."tenantId" = 'fafo-nation'
      AND challenge."sessionId" = p_session_id
      AND challenge."consumedAt" IS NOT NULL
      AND challenge."operationCanonical" = p."operationCanonical"
      AND challenge."operationFingerprint" = p."operationFingerprint"
      AND challenge."contextFingerprint" =
          encode(
              sha256(convert_to(challenge."contextCanonical",'UTF8')),
              'hex'
          )
      AND challenge."consumptionTransactionMarker" =
          p."issuanceTransactionMarker"
      AND challenge."policyVersion" = p."policyVersion";

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Protected proof observation unavailable';
    END IF;

    observed := clock_timestamp();

    IF observed < p."issuedAt"
       OR observed >= p."expiresAt"
       OR observed >= c."expiresAt"
       OR p."expiresAt" > c."expiresAt"
    THEN
        RAISE EXCEPTION 'Protected proof observation unavailable';
    END IF;

    -- Do not project either the supplied raw secret or
    -- the persisted digest. Only exact durable receipt data.

    RETURN jsonb_build_object(
        'status','PROOF_OBSERVED',
        'proofId',p."proofId",
        'issuedAt',to_char(
            p."issuedAt" AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ),
        'expiresAt',to_char(
            p."expiresAt" AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ),
        'retained',jsonb_build_object(
            'operationCanonical',p."operationCanonical",
            'operationFingerprint',p."operationFingerprint",
            'contextCanonical',c."contextCanonical",
            'contextFingerprint',c."contextFingerprint"
        )
    );
END
$_$;


--
-- Name: persist_administrator_operation_proof(text, text, text, bigint, bigint, text, text, timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.persist_administrator_operation_proof(p_challenge text, p_operation_fingerprint text, p_context_fingerprint text, p_previous_counter bigint, p_new_counter bigint, p_proof_id text, p_secret_digest text, p_verified_at timestamp with time zone, p_fresh_until timestamp with time zone) RETURNS TABLE("proofId" text, "issuedAt" timestamp with time zone, "expiresAt" timestamp with time zone)
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
    retained public."AdministratorOperationChallenge"%ROWTYPE;
    observed timestamptz;
    affected bigint;
BEGIN
    IF p_previous_counter IS NULL
       OR p_new_counter IS NULL
       OR p_previous_counter NOT BETWEEN 0 AND 4294967295
       OR p_new_counter NOT BETWEEN 0 AND 4294967295
       OR (
           p_new_counter <= p_previous_counter
           AND NOT (
               p_previous_counter = 0 AND p_new_counter = 0
           )
       ) THEN
        RAISE EXCEPTION 'Invalid verified counter progression';
    END IF;

    SELECT c.*
    INTO retained
    FROM public."AdministratorOperationChallenge" c
    WHERE c."challenge" = p_challenge
    FOR UPDATE;

    IF NOT FOUND OR retained."consumedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Protected challenge unavailable';
    END IF;

    IF retained."operationFingerprint" IS DISTINCT FROM
           p_operation_fingerprint
       OR retained."contextFingerprint" IS DISTINCT FROM
           p_context_fingerprint THEN
        RAISE EXCEPTION 'Protected issuance binding mismatch';
    END IF;

    IF retained."trustedCounter" IS DISTINCT FROM
           p_previous_counter THEN
        RAISE EXCEPTION 'Protected issuance counter mismatch';
    END IF;

    observed := pg_catalog.date_trunc(
        'milliseconds',pg_catalog.clock_timestamp()
    );

    IF observed < retained."issuedAt"
       OR observed >= retained."expiresAt"
       OR p_verified_at IS NULL
       OR NOT pg_catalog.isfinite(p_verified_at)
       OR p_verified_at < retained."issuedAt"
       OR p_verified_at > observed
       OR p_fresh_until IS NULL
       OR NOT pg_catalog.isfinite(p_fresh_until)
       OR pg_catalog.date_trunc(
           'milliseconds',p_fresh_until
       ) <= observed THEN
        RAISE EXCEPTION 'Protected issuance evidence expired or invalid';
    END IF;

    -- Existing challenge guard revalidates durable prerequisites.
    UPDATE public."AdministratorOperationChallenge" c
    SET "consumedAt" = pg_catalog.clock_timestamp()
    WHERE c."challenge" = retained."challenge"
      AND c."consumedAt" IS NULL;

    GET DIAGNOSTICS affected = ROW_COUNT;

    IF affected <> 1 THEN
        RAISE EXCEPTION 'Atomic challenge consumption failed';
    END IF;

    -- Advance only the independently protected, expected counter.
    UPDATE public."AdministratorCredentialAnchor" a
    SET "trustedCounter" = p_new_counter
    WHERE a."tenantId" = retained."tenantId"
      AND a."credentialId" = retained."credentialId"
      AND a."identityId" = retained."identityId"
      AND a."memberId" = retained."memberId"
      AND a."membershipId" = retained."membershipId"
      AND a."version" = retained."credentialAnchorVersion"
      AND a."publicKeySha256" = retained."publicKeySha256"
      AND a."trustedCounter" = p_previous_counter
      AND a."revokedAt" IS NULL;

    GET DIAGNOSTICS affected = ROW_COUNT;

    IF affected <> 1 THEN
        RAISE EXCEPTION 'Atomic credential counter advancement failed';
    END IF;

    -- The existing proof guard verifies same-transaction
    -- consumption, exact retained operation and independent counter.
    INSERT INTO public."AdministratorOperationProof" AS proof (
        "proofId","secretDigest","challenge",
        "operationCanonical","operationFingerprint",
        "verifiedCounter","policyVersion",
        "issuedAt","expiresAt","issuanceTransactionMarker"
    )
    VALUES (
        p_proof_id,p_secret_digest,retained."challenge",
        retained."operationCanonical",
        retained."operationFingerprint",
        p_new_counter,retained."policyVersion",
        pg_catalog.clock_timestamp(),
        pg_catalog.date_trunc('milliseconds',p_fresh_until),
        '0'
    )
    RETURNING proof."proofId",proof."issuedAt",proof."expiresAt"
    INTO "proofId","issuedAt","expiresAt";

    RETURN NEXT;
END
$$;


--
-- Name: prevent_administrator_anchor_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_administrator_anchor_truncate() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    RAISE EXCEPTION 'Credential anchor history cannot be truncated';
END;
$$;


--
-- Name: prevent_administrator_challenge_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_administrator_challenge_truncate() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    RAISE EXCEPTION 'Challenge history cannot be truncated';
END;
$$;


--
-- Name: prevent_administrator_proof_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_administrator_proof_truncate() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
    RAISE EXCEPTION 'Authorization proof history cannot be truncated';
END;
$$;


--
-- Name: require_administrator_proof_consumption(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.require_administrator_proof_consumption() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
    p public."AdministratorOperationProof"%ROWTYPE;
    c public."AdministratorOperationChallenge"%ROWTYPE;
    op jsonb;
    proof_identifier text;
BEGIN
    IF NOT starts_with(
        lower(NEW."evidenceReference"),
        'administrator-proof:'
    ) THEN
        RETURN NULL;
    END IF;

    IF NEW."evidenceReference" !~
        '^administrator-proof:[a-f0-9]{64}$'
    THEN
        RAISE EXCEPTION 'Malformed proof audit reference';
    END IF;

    proof_identifier := substring(
        NEW."evidenceReference" FROM 21
    );

    SELECT *
    INTO p
    FROM public."AdministratorOperationProof"
    WHERE "proofId" = proof_identifier;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced authorization proof unavailable';
    END IF;

    SELECT *
    INTO c
    FROM public."AdministratorOperationChallenge"
    WHERE "challenge" = p."challenge";

    IF NOT FOUND
       OR c."consumedAt" IS NULL
       OR c."tenantId" <> 'fafo-nation'
       OR c."operationCanonical"
          IS DISTINCT FROM p."operationCanonical"
       OR c."operationFingerprint"
          IS DISTINCT FROM p."operationFingerprint"
       OR c."consumptionTransactionMarker"
          IS DISTINCT FROM p."issuanceTransactionMarker"
       OR c."policyVersion" <> 1
       OR p."policyVersion" <> 1
    THEN
        RAISE EXCEPTION 'Proof audit context mismatch';
    END IF;

    op := p."operationCanonical"::jsonb;

    IF NEW."tenantId" IS DISTINCT FROM op->>1
       OR NEW."tenantId" IS DISTINCT FROM c."tenantId"
       OR NEW."grantId" IS DISTINCT FROM op->>5
       OR NEW."operationId" IS DISTINCT FROM op->>6
       OR NEW."action" IS DISTINCT FROM op->>7
       OR NEW."subjectId" IS DISTINCT FROM c."memberId"
       OR NEW."authorityReference"
          IS DISTINCT FROM c."administratorGrantId"
       OR NEW."transactionMarker"
          IS DISTINCT FROM pg_current_xact_id()::text
       OR NOT (
           (NEW."action" = 'ISSUE' AND NEW."version" = 0)
           OR
           (NEW."action" = 'REVOKE' AND NEW."version" = 1)
       )
    THEN
        RAISE EXCEPTION 'Proof audit operation mismatch';
    END IF;

    IF p."consumedAt" IS NULL THEN
        RAISE EXCEPTION 'Proof audit requires atomic proof consumption';
    END IF;

    IF p."consumedAt" < p."issuedAt"
       OR p."consumedAt" >= p."expiresAt"
       OR p."consumedAt" >= c."expiresAt"
       OR NEW."recordedAt" AT TIME ZONE 'UTC' <
          p."issuedAt"
       OR NEW."recordedAt" AT TIME ZONE 'UTC' >
          p."consumedAt"
    THEN
        RAISE EXCEPTION 'Proof audit chronology mismatch';
    END IF;

    PERFORM 1
    FROM public."TenantPermissionGrant" g
    WHERE g."tenantId" = NEW."tenantId"
      AND g."id" = NEW."grantId"
      AND g."memberId" = op->>2
      AND g."membershipId" = op->>3
      AND g."permission" = op->>4
      AND g."permission" NOT IN (
          'permission.manage','system.administer'
      )
      AND (
          (
              NEW."action" = 'ISSUE'
              AND g."issuanceReference" =
                  NEW."evidenceReference"
              AND g."issuedAt" = NEW."recordedAt"
          )
          OR
          (
              NEW."action" = 'REVOKE'
              AND g."state" = 'REVOKED'
              AND g."version" = 1
              AND g."revocationReference" =
                  NEW."evidenceReference"
              AND g."revokedAt" = NEW."recordedAt"
          )
      );

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Proof audit target binding mismatch';
    END IF;

    RETURN NULL;
END
$_$;




--
-- Name: AdministratorCredentialAnchor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AdministratorCredentialAnchor" (
    "tenantId" text NOT NULL,
    "credentialId" text NOT NULL,
    "identityId" text NOT NULL,
    "memberId" text NOT NULL,
    "membershipId" text NOT NULL,
    "publicKeySha256" text NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    "trustedCounter" bigint NOT NULL,
    "establishedAt" timestamp(3) with time zone DEFAULT clock_timestamp() NOT NULL,
    "enrollmentReference" text NOT NULL,
    "revokedAt" timestamp(3) with time zone,
    "revocationReference" text,
    CONSTRAINT "AdministratorCredentialAnchor_check" CHECK ((((version = 0) AND ("revokedAt" IS NULL) AND ("revocationReference" IS NULL)) OR ((version = 1) AND ("revokedAt" IS NOT NULL) AND ("revokedAt" >= "establishedAt") AND ("revocationReference" IS NOT NULL) AND ("revocationReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'::text)))),
    CONSTRAINT "AdministratorCredentialAnchor_credentialId_check" CHECK ((("credentialId" ~ '^[A-Za-z0-9_-]+$'::text) AND ((char_length("credentialId") >= 1) AND (char_length("credentialId") <= 1024)))),
    CONSTRAINT "AdministratorCredentialAnchor_enrollmentReference_check" CHECK (("enrollmentReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'::text)),
    CONSTRAINT "AdministratorCredentialAnchor_publicKeySha256_check" CHECK (("publicKeySha256" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorCredentialAnchor_trustedCounter_check" CHECK ((("trustedCounter" >= 0) AND ("trustedCounter" <= '4294967295'::bigint)))
);


--
-- Name: AdministratorOperationChallenge; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AdministratorOperationChallenge" (
    challenge text NOT NULL,
    nonce text NOT NULL,
    "tenantId" text NOT NULL,
    "identityId" text NOT NULL,
    "memberId" text NOT NULL,
    "membershipId" text NOT NULL,
    "credentialId" text NOT NULL,
    "credentialAnchorVersion" integer CONSTRAINT "AdministratorOperationChalleng_credentialAnchorVersion_not_null" NOT NULL,
    "publicKeySha256" text NOT NULL,
    "trustedCounter" bigint NOT NULL,
    "sessionId" text NOT NULL,
    "administratorGrantId" text NOT NULL,
    "administratorGrantVersion" integer CONSTRAINT "AdministratorOperationChalle_administratorGrantVersion_not_null" NOT NULL,
    "operationFingerprint" text NOT NULL,
    "contextFingerprint" text NOT NULL,
    "policyVersion" integer NOT NULL,
    "evidenceEvaluatedAt" timestamp(3) with time zone NOT NULL,
    "sessionAuthenticatedAt" timestamp(3) with time zone NOT NULL,
    "sessionVerifiedAt" timestamp(3) with time zone NOT NULL,
    "sessionEvaluatedAt" timestamp(3) with time zone NOT NULL,
    "sessionFreshUntil" timestamp(3) with time zone NOT NULL,
    "permissionEffectiveAt" timestamp(3) with time zone NOT NULL,
    "permissionEvaluatedAt" timestamp(3) with time zone NOT NULL,
    "permissionFreshUntil" timestamp(3) with time zone NOT NULL,
    "issuedAt" timestamp(3) with time zone NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "consumedAt" timestamp(3) with time zone,
    "consumptionTransactionMarker" text,
    "operationCanonical" text NOT NULL,
    "contextCanonical" text NOT NULL,
    CONSTRAINT "AdministratorChallenge_consumption_marker_check" CHECK (((("consumedAt" IS NULL) AND ("consumptionTransactionMarker" IS NULL)) OR (("consumedAt" IS NOT NULL) AND ("consumptionTransactionMarker" IS NOT NULL) AND ("consumptionTransactionMarker" ~ '^[0-9]+$'::text)))),
    CONSTRAINT "AdministratorChallenge_context_bytes_check" CHECK ((((octet_length("contextCanonical") >= 1) AND (octet_length("contextCanonical") <= 16384)) AND (encode(sha256(convert_to("contextCanonical", 'UTF8'::name)), 'hex'::text) = "contextFingerprint"))),
    CONSTRAINT "AdministratorChallenge_operation_bytes_check" CHECK ((((octet_length("operationCanonical") >= 1) AND (octet_length("operationCanonical") <= 8192)) AND (encode(sha256(convert_to("operationCanonical", 'UTF8'::name)), 'hex'::text) = "operationFingerprint"))),
    CONSTRAINT "AdministratorOperationChallenge_administratorGrantVersion_check" CHECK (("administratorGrantVersion" = 0)),
    CONSTRAINT "AdministratorOperationChallenge_challenge_check" CHECK ((challenge ~ '^[A-Za-z0-9_-]{43}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_check" CHECK ((("sessionAuthenticatedAt" <= "sessionVerifiedAt") AND ("sessionVerifiedAt" <= "sessionEvaluatedAt") AND ("sessionEvaluatedAt" <= "permissionEvaluatedAt") AND ("permissionEffectiveAt" <= "permissionEvaluatedAt") AND ("permissionEvaluatedAt" <= "evidenceEvaluatedAt") AND ("evidenceEvaluatedAt" <= "issuedAt") AND ("sessionFreshUntil" > "sessionEvaluatedAt") AND ("permissionFreshUntil" > "permissionEvaluatedAt"))),
    CONSTRAINT "AdministratorOperationChallenge_check1" CHECK ((("expiresAt" > "issuedAt") AND ("expiresAt" <= ("issuedAt" + '00:00:30'::interval)) AND ("expiresAt" <= "sessionFreshUntil") AND ("expiresAt" <= "permissionFreshUntil") AND ("expiresAt" <= ("sessionAuthenticatedAt" + '00:05:00'::interval)) AND ("expiresAt" <= ("sessionVerifiedAt" + '00:00:30'::interval)) AND ("expiresAt" <= ("permissionEvaluatedAt" + '00:00:30'::interval)))),
    CONSTRAINT "AdministratorOperationChallenge_check2" CHECK ((("consumedAt" IS NULL) OR (("consumedAt" >= "issuedAt") AND ("consumedAt" < "expiresAt")))),
    CONSTRAINT "AdministratorOperationChallenge_contextFingerprint_check" CHECK (("contextFingerprint" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_credentialAnchorVersion_check" CHECK (("credentialAnchorVersion" = 0)),
    CONSTRAINT "AdministratorOperationChallenge_nonce_check" CHECK ((nonce ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_operationFingerprint_check" CHECK (("operationFingerprint" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_policyVersion_check" CHECK (("policyVersion" = 1)),
    CONSTRAINT "AdministratorOperationChallenge_publicKeySha256_check" CHECK (("publicKeySha256" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_sessionId_check" CHECK (("sessionId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'::text)),
    CONSTRAINT "AdministratorOperationChallenge_tenantId_check" CHECK (("tenantId" = 'fafo-nation'::text)),
    CONSTRAINT "AdministratorOperationChallenge_trustedCounter_check" CHECK ((("trustedCounter" >= 0) AND ("trustedCounter" <= '4294967295'::bigint)))
);


--
-- Name: AdministratorOperationProof; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AdministratorOperationProof" (
    "proofId" text NOT NULL,
    "secretDigest" text NOT NULL,
    challenge text NOT NULL,
    "operationCanonical" text NOT NULL,
    "operationFingerprint" text NOT NULL,
    "verifiedCounter" bigint NOT NULL,
    "policyVersion" integer NOT NULL,
    "issuedAt" timestamp(3) with time zone NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "issuanceTransactionMarker" text NOT NULL,
    "consumedAt" timestamp(3) with time zone,
    CONSTRAINT "AdministratorOperationProof_check" CHECK ((encode(sha256(convert_to("operationCanonical", 'UTF8'::name)), 'hex'::text) = "operationFingerprint")),
    CONSTRAINT "AdministratorOperationProof_check1" CHECK ((("expiresAt" > "issuedAt") AND ("expiresAt" <= ("issuedAt" + '00:00:30'::interval)))),
    CONSTRAINT "AdministratorOperationProof_check2" CHECK ((("consumedAt" IS NULL) OR (("consumedAt" >= "issuedAt") AND ("consumedAt" < "expiresAt")))),
    CONSTRAINT "AdministratorOperationProof_issuanceTransactionMarker_check" CHECK (("issuanceTransactionMarker" ~ '^[0-9]+$'::text)),
    CONSTRAINT "AdministratorOperationProof_operationCanonical_check" CHECK (((octet_length("operationCanonical") >= 1) AND (octet_length("operationCanonical") <= 8192))),
    CONSTRAINT "AdministratorOperationProof_operationFingerprint_check" CHECK (("operationFingerprint" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationProof_policyVersion_check" CHECK (("policyVersion" = 1)),
    CONSTRAINT "AdministratorOperationProof_proofId_check" CHECK (("proofId" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationProof_secretDigest_check" CHECK (("secretDigest" ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT "AdministratorOperationProof_verifiedCounter_check" CHECK ((("verifiedCounter" >= 0) AND ("verifiedCounter" <= '4294967295'::bigint)))
);


--
-- Name: AdministratorCredentialAnchor AdministratorCredentialAnchor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorCredentialAnchor"
    ADD CONSTRAINT "AdministratorCredentialAnchor_pkey" PRIMARY KEY ("tenantId", "credentialId");


--
-- Name: AdministratorOperationChallenge AdministratorOperationChallenge_nonce_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationChallenge"
    ADD CONSTRAINT "AdministratorOperationChallenge_nonce_key" UNIQUE (nonce);


--
-- Name: AdministratorOperationChallenge AdministratorOperationChallenge_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationChallenge"
    ADD CONSTRAINT "AdministratorOperationChallenge_pkey" PRIMARY KEY (challenge);


--
-- Name: AdministratorOperationProof AdministratorOperationProof_challenge_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationProof"
    ADD CONSTRAINT "AdministratorOperationProof_challenge_key" UNIQUE (challenge);


--
-- Name: AdministratorOperationProof AdministratorOperationProof_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationProof"
    ADD CONSTRAINT "AdministratorOperationProof_pkey" PRIMARY KEY ("proofId");


--
-- Name: AdministratorOperationProof AdministratorOperationProof_secretDigest_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationProof"
    ADD CONSTRAINT "AdministratorOperationProof_secretDigest_key" UNIQUE ("secretDigest");


--
-- Name: AdministratorCredentialAnchor_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AdministratorCredentialAnchor_scope_idx" ON public."AdministratorCredentialAnchor" USING btree ("tenantId", "identityId", version);


--
-- Name: AdministratorOperationChallenge_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AdministratorOperationChallenge_scope_idx" ON public."AdministratorOperationChallenge" USING btree ("tenantId", "identityId", "expiresAt");


--
-- Name: AdministratorOperationProof_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AdministratorOperationProof_expiry_idx" ON public."AdministratorOperationProof" USING btree ("expiresAt", "consumedAt");


--
-- Name: AdministratorCredentialAnchor administrator_credential_anchor_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_credential_anchor_guard BEFORE INSERT OR DELETE OR UPDATE ON public."AdministratorCredentialAnchor" FOR EACH ROW EXECUTE FUNCTION public.guard_administrator_credential_anchor();


--
-- Name: AdministratorCredentialAnchor administrator_credential_anchor_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_credential_anchor_no_truncate BEFORE TRUNCATE ON public."AdministratorCredentialAnchor" FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_administrator_anchor_truncate();


--
-- Name: AdministratorOperationChallenge administrator_operation_challenge_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_operation_challenge_guard BEFORE INSERT OR DELETE OR UPDATE ON public."AdministratorOperationChallenge" FOR EACH ROW EXECUTE FUNCTION public.guard_administrator_operation_challenge();


--
-- Name: AdministratorOperationChallenge administrator_operation_challenge_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_operation_challenge_no_truncate BEFORE TRUNCATE ON public."AdministratorOperationChallenge" FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_administrator_challenge_truncate();


--
-- Name: AdministratorOperationProof administrator_operation_proof_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_operation_proof_guard BEFORE INSERT OR DELETE OR UPDATE ON public."AdministratorOperationProof" FOR EACH ROW EXECUTE FUNCTION public.guard_administrator_operation_proof();


--
-- Name: AdministratorOperationProof administrator_operation_proof_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER administrator_operation_proof_no_truncate BEFORE TRUNCATE ON public."AdministratorOperationProof" FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_administrator_proof_truncate();


--
-- Name: TenantPermissionGrantEvent administrator_proof_require_consumption; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER administrator_proof_require_consumption AFTER INSERT ON public."TenantPermissionGrantEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_administrator_proof_consumption();


--
-- Name: AdministratorOperationChallenge zz_administrator_challenge_consumption_marker; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_administrator_challenge_consumption_marker BEFORE INSERT OR UPDATE ON public."AdministratorOperationChallenge" FOR EACH ROW EXECUTE FUNCTION public.mark_administrator_challenge_consumption();


--
-- Name: AdministratorCredentialAnchor AdministratorCredentialAnchor_credentialId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorCredentialAnchor"
    ADD CONSTRAINT "AdministratorCredentialAnchor_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES public."FounderWebAuthnCredential"(id) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorCredentialAnchor AdministratorCredentialAnchor_identityId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorCredentialAnchor"
    ADD CONSTRAINT "AdministratorCredentialAnchor_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES public."AuthenticationIdentity"(id) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorCredentialAnchor AdministratorCredentialAnchor_membershipId_memberId_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorCredentialAnchor"
    ADD CONSTRAINT "AdministratorCredentialAnchor_membershipId_memberId_tenant_fkey" FOREIGN KEY ("membershipId", "memberId", "tenantId") REFERENCES public."TenantMembership"(id, "memberId", "tenantId") ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorOperationChallenge AdministratorOperationChallen_membershipId_memberId_tenant_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationChallenge"
    ADD CONSTRAINT "AdministratorOperationChallen_membershipId_memberId_tenant_fkey" FOREIGN KEY ("membershipId", "memberId", "tenantId") REFERENCES public."TenantMembership"(id, "memberId", "tenantId") ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorOperationChallenge AdministratorOperationChallen_tenantId_administratorGrantI_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationChallenge"
    ADD CONSTRAINT "AdministratorOperationChallen_tenantId_administratorGrantI_fkey" FOREIGN KEY ("tenantId", "administratorGrantId") REFERENCES public."TenantPermissionGrant"("tenantId", id) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorOperationChallenge AdministratorOperationChallenge_tenantId_credentialId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationChallenge"
    ADD CONSTRAINT "AdministratorOperationChallenge_tenantId_credentialId_fkey" FOREIGN KEY ("tenantId", "credentialId") REFERENCES public."AdministratorCredentialAnchor"("tenantId", "credentialId") ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AdministratorOperationProof AdministratorOperationProof_challenge_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AdministratorOperationProof"
    ADD CONSTRAINT "AdministratorOperationProof_challenge_fkey" FOREIGN KEY (challenge) REFERENCES public."AdministratorOperationChallenge"(challenge) ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--



REVOKE ALL ON TABLE public."AdministratorCredentialAnchor" FROM PUBLIC;
REVOKE ALL ON TABLE public."AdministratorOperationChallenge" FROM PUBLIC;
REVOKE ALL ON TABLE public."AdministratorOperationProof" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.execute_administrator_operation_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_administrator_credential_anchor() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_administrator_operation_challenge() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_administrator_operation_proof() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lock_administrator_operation_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_administrator_challenge_consumption() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.observe_administrator_execution_proof(p_proof_id text, p_secret text, p_operation_canonical text, p_session_id text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.persist_administrator_operation_proof(p_challenge text, p_operation_fingerprint text, p_context_fingerprint text, p_previous_counter bigint, p_new_counter bigint, p_proof_id text, p_secret_digest text, p_verified_at timestamp with time zone, p_fresh_until timestamp with time zone) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_administrator_anchor_truncate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_administrator_challenge_truncate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_administrator_proof_truncate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.require_administrator_proof_consumption() FROM PUBLIC;
COMMIT;

-- Candidate commit-check safeguard.
-- Not an absolute physical commit-time guarantee.
-- Deferred constraints can be forced to execute early.

CREATE FUNCTION public.require_administrator_commit_freshness()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $freshness$
BEGIN
    IF NEW."consumedAt" IS NULL
       OR NEW."consumedAt" >= NEW."expiresAt"
       OR clock_timestamp() >= NEW."expiresAt"
    THEN
        RAISE EXCEPTION
            'Authorization expired before deferred commit validation';
    END IF;

    RETURN NULL;
END
$freshness$;

CREATE CONSTRAINT TRIGGER administrator_proof_commit_freshness
AFTER UPDATE OF "consumedAt"
ON public."AdministratorOperationProof"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (
    OLD."consumedAt" IS NULL
    AND NEW."consumedAt" IS NOT NULL
)
EXECUTE FUNCTION public.require_administrator_commit_freshness();

REVOKE ALL ON FUNCTION
public.require_administrator_commit_freshness()
FROM PUBLIC;