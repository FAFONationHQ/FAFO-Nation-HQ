BEGIN;

-- Controlled credential replacement executor.
-- No application execution grants.
-- Existing unconditional recovery refusal remains installed.
-- Cryptographic verification remains an independent prerequisite.

CREATE FUNCTION public.execute_owner_recovery_credential_mutation(
    p_tenant_id text,
    p_authorization_id text,
    p_replacement_id text,
    p_replacement_key bytea,
    p_replacement_counter bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    execution public."OwnerRecoveryExecution"%ROWTYPE;
    historical public."FounderWebAuthnCredential"%ROWTYPE;
    historical_anchor public."AdministratorCredentialAnchor"%ROWTYPE;
    computed_fingerprint text;
    replacement_key_hash text;
    affected bigint;
BEGIN
    IF p_tenant_id IS NULL
       OR p_authorization_id IS NULL
       OR p_replacement_id IS NULL
       OR p_replacement_key IS NULL
       OR p_replacement_counter IS NULL
       OR length(p_replacement_id) NOT BETWEEN 1 AND 1024
       OR p_replacement_id !~ '^[A-Za-z0-9_-]+$'
       OR octet_length(p_replacement_key) NOT BETWEEN 1 AND 8192
       OR p_replacement_counter NOT BETWEEN 0 AND 4294967295
    THEN
        RAISE EXCEPTION 'Invalid replacement credential material';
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

    IF execution."operation" <> 'REPLACE_CREDENTIAL'
       OR execution."replacementFingerprint" IS NULL
       OR execution."targetId" = p_replacement_id
       OR clock_timestamp() < execution."recordedAt"
       OR clock_timestamp() >= execution."expiresAt"
    THEN
        RAISE EXCEPTION 'Credential recovery execution denied';
    END IF;

    IF (
        SELECT count(*)
        FROM public."OwnerRecoveryExecution" e
        WHERE e."transactionMarker" = pg_current_xact_id()
    ) <> 1 THEN
        RAISE EXCEPTION 'Ambiguous recovery transaction';
    END IF;

    IF EXISTS (
        SELECT FROM public."OwnerRecoveryMutationEvidence" m
        WHERE m."tenantId" = p_tenant_id
          AND m."authorizationId" = p_authorization_id
    ) THEN
        RAISE EXCEPTION 'Recovery mutation already attempted';
    END IF;

    computed_fingerprint := encode(
        sha256(
            convert_to(
                replace(
                    json_build_array(
                        'nrdc-owner-replacement-credential-v1',
                        p_replacement_id,
                        rtrim(
                            translate(
                                replace(
                                    encode(p_replacement_key,'base64'),
                                    chr(10),''
                                ),
                                '+/','-_'
                            ),
                            '='
                        )
                    )::text,
                    ', ',
                    ','
                ),
                'UTF8'
            )
        ),
        'hex'
    );

    IF computed_fingerprint IS DISTINCT FROM
       execution."replacementFingerprint"
    THEN
        RAISE EXCEPTION 'Replacement fingerprint mismatch';
    END IF;

    replacement_key_hash :=
        encode(sha256(p_replacement_key),'hex');

    -- Lock the historical anchor before the credential.
    SELECT a.* INTO STRICT historical_anchor
    FROM public."AdministratorCredentialAnchor" a
    WHERE a."tenantId" = execution."tenantId"
      AND a."credentialId" = execution."targetId"
      AND a."identityId" = execution."identityId"
      AND a."memberId" = execution."memberId"
      AND a."membershipId" = execution."membershipId"
      AND a.version = 0
      AND a."revokedAt" IS NULL
    FOR UPDATE;

    SELECT c.* INTO STRICT historical
    FROM public."FounderWebAuthnCredential" c
    WHERE c.id = execution."targetId"
      AND c."tenantId" = execution."tenantId"
      AND c."identityId" = execution."identityId"
      AND c."memberId" = execution."memberId"
      AND c."membershipId" = execution."membershipId"
      AND c."revokedAt" IS NULL
    FOR UPDATE;

    IF encode(sha256(historical."publicKey"),'hex')
       IS DISTINCT FROM historical_anchor."publicKeySha256"
       OR historical."publicKey" = p_replacement_key
       OR historical_anchor."publicKeySha256" = replacement_key_hash
    THEN
        RAISE EXCEPTION 'Historical credential integrity denied';
    END IF;

    IF EXISTS (
        SELECT FROM public."FounderWebAuthnCredential" c
        WHERE c.id = p_replacement_id
    ) THEN
        RAISE EXCEPTION 'Replacement credential identity already exists';
    END IF;

    IF (
        SELECT count(*)
        FROM public."FounderWebAuthnCredential" c
        WHERE c."identityId" = execution."identityId"
          AND c."revokedAt" IS NULL
    ) <> 1 THEN
        RAISE EXCEPTION 'Ambiguous active credential state';
    END IF;

    IF (
        SELECT count(*)
        FROM public."AdministratorCredentialAnchor" a
        WHERE a."tenantId" = execution."tenantId"
          AND a."identityId" = execution."identityId"
          AND a."revokedAt" IS NULL
    ) <> 1 THEN
        RAISE EXCEPTION 'Ambiguous active anchor state';
    END IF;

    IF clock_timestamp() >= execution."expiresAt" THEN
        RAISE EXCEPTION 'Recovery authorization expired';
    END IF;

    UPDATE public."AdministratorCredentialAnchor"
    SET version = 1,
        "revokedAt" = clock_timestamp(),
        "revocationReference" = execution."resultReference"
    WHERE "tenantId" = execution."tenantId"
      AND "credentialId" = historical.id
      AND version = 0
      AND "revokedAt" IS NULL;

    GET DIAGNOSTICS affected = ROW_COUNT;

    IF affected <> 1 THEN
        RAISE EXCEPTION 'Historical anchor revocation failed';
    END IF;

    UPDATE public."FounderWebAuthnCredential"
    SET "revokedAt" = clock_timestamp()
    WHERE id = historical.id
      AND "tenantId" = execution."tenantId"
      AND "revokedAt" IS NULL;

    GET DIAGNOSTICS affected = ROW_COUNT;

    IF affected <> 1 THEN
        RAISE EXCEPTION 'Historical credential revocation failed';
    END IF;

    INSERT INTO public."FounderWebAuthnCredential" (
        id,
        "identityId",
        "memberId",
        "membershipId",
        "tenantId",
        "publicKey",
        counter,
        "createdAt"
    ) VALUES (
        p_replacement_id,
        execution."identityId",
        execution."memberId",
        execution."membershipId",
        execution."tenantId",
        p_replacement_key,
        p_replacement_counter,
        clock_timestamp()
    );

    INSERT INTO public."AdministratorCredentialAnchor" (
        "tenantId",
        "credentialId",
        "identityId",
        "memberId",
        "membershipId",
        "publicKeySha256",
        version,
        "trustedCounter",
        "establishedAt",
        "enrollmentReference"
    ) VALUES (
        execution."tenantId",
        p_replacement_id,
        execution."identityId",
        execution."memberId",
        execution."membershipId",
        replacement_key_hash,
        0,
        p_replacement_counter,
        clock_timestamp(),
        execution."resultReference"
    );

    IF (
        SELECT count(*)
        FROM public."OwnerRecoveryMutationEvidence" m
        WHERE m."tenantId" = execution."tenantId"
          AND m."authorizationId" = execution."authorizationId"
          AND m."transactionMarker" = pg_current_xact_id()
    ) <> 4 THEN
        RAISE EXCEPTION 'Incomplete captured recovery mutation';
    END IF;

    IF clock_timestamp() >= execution."expiresAt" THEN
        RAISE EXCEPTION 'Recovery mutation deadline exceeded';
    END IF;

    -- Deferred reciprocity and freshness checks remain installed.
    -- No early constraint evaluation or commit authority.
    -- The unconditional refusal still prevents durable recovery.

    RETURN;
END;
$$;

REVOKE ALL ON FUNCTION
    public.execute_owner_recovery_credential_mutation(
        text,text,text,bytea,bigint
    )
FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(
                coalesce(p.proacl,acldefault('f',p.proowner))
            ) a
        WHERE p.oid =
            'public.execute_owner_recovery_credential_mutation(text,text,text,bytea,bigint)'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected credential executor privileges';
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
