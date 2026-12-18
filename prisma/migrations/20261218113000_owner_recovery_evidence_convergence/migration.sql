BEGIN;

-- Supersede physical row transaction identifiers with explicit
-- transaction-bound mutation evidence.
-- Preserve existing credential scope and fingerprint checks.
-- No recovery activation or runtime grants.

CREATE OR REPLACE FUNCTION public.require_owner_recovery_credential_evidence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
DECLARE
    historical public."FounderWebAuthnCredential"%ROWTYPE;
    replacement public."FounderWebAuthnCredential"%ROWTYPE;
    historical_anchor public."AdministratorCredentialAnchor"%ROWTYPE;
    replacement_anchor public."AdministratorCredentialAnchor"%ROWTYPE;
    computed_fingerprint text;
BEGIN
    IF TG_OP <> 'INSERT'
       OR TG_RELID <>
          'public."OwnerRecoveryExecution"'::regclass
    THEN
        RAISE EXCEPTION 'Invalid credential recovery boundary';
    END IF;

    IF NEW."operation" <> 'REPLACE_CREDENTIAL' THEN
        RETURN NULL;
    END IF;

    IF NEW."transactionMarker"
           IS DISTINCT FROM pg_current_xact_id()
       OR NEW."replacementFingerprint" IS NULL
       OR NEW."resultReference" !~ '^[a-f0-9]{64}$'
    THEN
        RAISE EXCEPTION 'Invalid credential recovery execution';
    END IF;

    SELECT c.* INTO STRICT historical
    FROM public."FounderWebAuthnCredential" c
    WHERE c.id = NEW."targetId"
      AND c."tenantId" = NEW."tenantId"
      AND c."identityId" = NEW."identityId"
      AND c."memberId" = NEW."memberId"
      AND c."membershipId" = NEW."membershipId"
      AND c."revokedAt" IS NOT NULL
      AND c."revokedAt" >=
          date_trunc('milliseconds', NEW."recordedAt")
      AND c."revokedAt" < NEW."expiresAt"
    FOR SHARE;

    SELECT a.* INTO STRICT historical_anchor
    FROM public."AdministratorCredentialAnchor" a
    WHERE a."tenantId" = NEW."tenantId"
      AND a."credentialId" = historical.id
      AND a."identityId" = NEW."identityId"
      AND a."memberId" = NEW."memberId"
      AND a."membershipId" = NEW."membershipId"
      AND a.version = 1
      AND a."revokedAt" IS NOT NULL
      AND a."revocationReference" = NEW."resultReference"
      AND a."revokedAt" >=
          date_trunc('milliseconds', NEW."recordedAt")
      AND a."revokedAt" < NEW."expiresAt"
      AND a."publicKeySha256" =
          encode(sha256(historical."publicKey"), 'hex')
    FOR SHARE;

    SELECT a.* INTO STRICT replacement_anchor
    FROM public."AdministratorCredentialAnchor" a
    WHERE a."tenantId" = NEW."tenantId"
      AND a."identityId" = NEW."identityId"
      AND a."memberId" = NEW."memberId"
      AND a."membershipId" = NEW."membershipId"
      AND a."credentialId" <> historical.id
      AND a.version = 0
      AND a."revokedAt" IS NULL
      AND a."revocationReference" IS NULL
      AND a."enrollmentReference" = NEW."resultReference"
      AND a."establishedAt" >=
          date_trunc('milliseconds', NEW."recordedAt")
      AND a."establishedAt" < NEW."expiresAt"
    FOR SHARE;

    SELECT c.* INTO STRICT replacement
    FROM public."FounderWebAuthnCredential" c
    WHERE c.id = replacement_anchor."credentialId"
      AND c."tenantId" = NEW."tenantId"
      AND c."identityId" = NEW."identityId"
      AND c."memberId" = NEW."memberId"
      AND c."membershipId" = NEW."membershipId"
      AND c."revokedAt" IS NULL
      AND c."createdAt" >=
          date_trunc('milliseconds', NEW."recordedAt")
      AND c."createdAt" < NEW."expiresAt"
      AND c."counter" = replacement_anchor."trustedCounter"
      AND c."publicKey" <> historical."publicKey"
      AND encode(sha256(c."publicKey"), 'hex') =
          replacement_anchor."publicKeySha256"
    FOR SHARE;

    -- Require all four actual mutations to have been captured
    -- under the same recovery authorization and transaction.
    IF (
        SELECT count(*)
        FROM public."OwnerRecoveryMutationEvidence" m
        WHERE m."tenantId" = NEW."tenantId"
          AND m."authorizationId" = NEW."authorizationId"
    ) <> 4 THEN
        RAISE EXCEPTION 'Incomplete credential mutation evidence';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM (
            VALUES
                (
                    'HISTORICAL_CREDENTIAL_REVOKED',
                    historical.id
                ),
                (
                    'HISTORICAL_ANCHOR_REVOKED',
                    historical.id
                ),
                (
                    'REPLACEMENT_CREDENTIAL_CREATED',
                    replacement.id
                ),
                (
                    'REPLACEMENT_ANCHOR_CREATED',
                    replacement.id
                )
        ) AS required(kind, object_id)
        WHERE NOT EXISTS (
            SELECT 1
            FROM public."OwnerRecoveryMutationEvidence" m
            WHERE m."tenantId" = NEW."tenantId"
              AND m."authorizationId" = NEW."authorizationId"
              AND m."mutationKind" = required.kind
              AND m."objectId" = required.object_id
              AND m."transactionMarker" =
                  NEW."transactionMarker"
              AND m."transactionMarker" =
                  pg_current_xact_id()
              AND m."recordedAt" >= NEW."recordedAt"
              AND m."recordedAt" < NEW."expiresAt"
        )
    ) THEN
        RAISE EXCEPTION 'Credential mutation evidence mismatch';
    END IF;

    computed_fingerprint := encode(
        sha256(convert_to(
            replace(
                json_build_array(
                    'nrdc-owner-replacement-credential-v1'::text,
                    replacement.id,
                    rtrim(
                        translate(
                            replace(
                                encode(replacement."publicKey", 'base64'),
                                chr(10), ''
                            ),
                            '+/', '-_'
                        ),
                        '='
                    )
                )::text,
                ', ', ','
            ),
            'UTF8'
        )),
        'hex'
    );

    IF computed_fingerprint
           IS DISTINCT FROM NEW."replacementFingerprint"
    THEN
        RAISE EXCEPTION 'Replacement fingerprint mismatch';
    END IF;

    IF (
        SELECT count(*)
        FROM public."FounderWebAuthnCredential" c
        WHERE c."identityId" = NEW."identityId"
          AND c."revokedAt" IS NULL
    ) <> 1 OR (
        SELECT count(*)
        FROM public."AdministratorCredentialAnchor" a
        WHERE a."tenantId" = NEW."tenantId"
          AND a."identityId" = NEW."identityId"
          AND a."revokedAt" IS NULL
    ) <> 1 THEN
        RAISE EXCEPTION 'Competing active recovery credentials';
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION
    public.require_owner_recovery_credential_evidence()
FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p,
            LATERAL aclexplode(
                coalesce(p.proacl, acldefault('f',p.proowner))
            ) a
        WHERE p.oid =
            'public.require_owner_recovery_credential_evidence()'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected credential guard privileges';
    END IF;

    IF NOT EXISTS (
        SELECT FROM pg_trigger
        WHERE tgrelid =
            'public."OwnerRecoveryExecution"'::regclass
          AND tgname =
              'owner_recovery_credential_reciprocity'
          AND tgfoid =
              'public.require_owner_recovery_credential_evidence()'::regprocedure
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION 'Credential reciprocity binding missing';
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
