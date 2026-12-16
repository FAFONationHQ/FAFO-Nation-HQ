BEGIN;

-- Laboratory-only extension of the existing non-login issuer
-- executor. No additional login role or direct issuer table grant.

GRANT INSERT (
    "challenge","nonce","tenantId","identityId",
    "memberId","membershipId","credentialId",
    "credentialAnchorVersion","publicKeySha256",
    "trustedCounter","sessionId","administratorGrantId",
    "administratorGrantVersion","operationFingerprint",
    "contextFingerprint","policyVersion",
    "evidenceEvaluatedAt","sessionAuthenticatedAt",
    "sessionVerifiedAt","sessionEvaluatedAt",
    "sessionFreshUntil","permissionEffectiveAt",
    "permissionEvaluatedAt","permissionFreshUntil",
    "issuedAt","expiresAt",
    "operationCanonical","contextCanonical"
)
ON public."AdministratorOperationChallenge"
TO nrdc_d23_executor;

CREATE POLICY d47_challenge_insert
ON public."AdministratorOperationChallenge"
FOR INSERT TO nrdc_d23_executor
WITH CHECK (
    "tenantId" = 'fafo-nation'
    AND "consumedAt" IS NULL
);

CREATE FUNCTION public.read_protected_administrator_credential(
    p_identity text,
    p_member text,
    p_membership text,
    p_credential text
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
    SELECT jsonb_build_object(
        'anchor',jsonb_build_object(
            'tenantId',a."tenantId",
            'identityId',a."identityId",
            'memberId',a."memberId",
            'membershipId',a."membershipId",
            'credentialId',a."credentialId",
            'publicKeySha256',a."publicKeySha256",
            'version',a."version",
            'revokedAt',a."revokedAt"
        ),
        'credential',jsonb_build_object(
            'tenantId',c."tenantId",
            'identityId',c."identityId",
            'memberId',c."memberId",
            'membershipId',c."membershipId",
            'id',c.id,
            'publicKeyHex',encode(c."publicKey",'hex'),
            'revokedAt',c."revokedAt"
        ),
        'trustedCounter',a."trustedCounter"
    )
    FROM public."AdministratorCredentialAnchor" a
    JOIN public."FounderWebAuthnCredential" c
        ON c.id = a."credentialId"
    JOIN public."AuthenticationIdentity" i
        ON i.id = a."identityId"
    JOIN public."TenantMembership" m
        ON m.id = a."membershipId"
        AND m."memberId" = a."memberId"
        AND m."tenantId" = a."tenantId"
    JOIN public."User" u
        ON u.id = a."memberId"
    JOIN public."Tenant" t
        ON t.id = a."tenantId"
    WHERE a."tenantId" = 'fafo-nation'
      AND a."identityId" = p_identity
      AND a."memberId" = p_member
      AND a."membershipId" = p_membership
      AND a."credentialId" = p_credential
      AND a."version" = 0
      AND a."revokedAt" IS NULL
      AND c."tenantId" = a."tenantId"
      AND c."identityId" = a."identityId"
      AND c."memberId" = a."memberId"
      AND c."membershipId" = a."membershipId"
      AND c."revokedAt" IS NULL
      AND encode(sha256(c."publicKey"),'hex') =
          a."publicKeySha256"
      AND i."memberId" = a."memberId"
      AND i.status = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m.status = 'ACTIVE'
      AND u.status = 'ACTIVE'
      AND t.status = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND t."suspensionReason" IS NULL;
$body$;

CREATE FUNCTION public.create_protected_administrator_challenge(
    p_request jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
    r public."AdministratorOperationChallenge"%ROWTYPE;
    retained public."AdministratorOperationChallenge"%ROWTYPE;

    allowed text[] := ARRAY[
        'challenge','nonce','tenantId','identityId',
        'memberId','membershipId','credentialId',
        'credentialAnchorVersion','publicKeySha256',
        'trustedCounter','sessionId','administratorGrantId',
        'administratorGrantVersion','operationFingerprint',
        'contextFingerprint','policyVersion',
        'evidenceEvaluatedAt','sessionAuthenticatedAt',
        'sessionVerifiedAt','sessionEvaluatedAt',
        'sessionFreshUntil','permissionEffectiveAt',
        'permissionEvaluatedAt','permissionFreshUntil',
        'operationCanonical','contextCanonical'
    ];
BEGIN
    IF p_request IS NULL
       OR jsonb_typeof(p_request) <> 'object'
       OR NOT (p_request ?& allowed)
       OR (p_request - allowed) <> '{}'::jsonb
    THEN
        RAISE EXCEPTION 'Protected challenge request unavailable';
    END IF;

    r := jsonb_populate_record(
        NULL::public."AdministratorOperationChallenge",
        p_request
    );

    IF r."tenantId" IS DISTINCT FROM 'fafo-nation'
       OR r."policyVersion" IS DISTINCT FROM 1
       OR r."operationCanonical" IS NULL
       OR r."contextCanonical" IS NULL
       OR encode(
           sha256(convert_to(r."operationCanonical",'UTF8')),
           'hex'
       ) IS DISTINCT FROM r."operationFingerprint"
       OR encode(
           sha256(convert_to(r."contextCanonical",'UTF8')),
           'hex'
       ) IS DISTINCT FROM r."contextFingerprint"
    THEN
        RAISE EXCEPTION 'Protected challenge binding unavailable';
    END IF;

    -- The original database trigger owns issuance time,
    -- expiry and durable authority prerequisite validation.

    INSERT INTO public."AdministratorOperationChallenge" (
        "challenge","nonce","tenantId","identityId",
        "memberId","membershipId","credentialId",
        "credentialAnchorVersion","publicKeySha256",
        "trustedCounter","sessionId","administratorGrantId",
        "administratorGrantVersion","operationFingerprint",
        "contextFingerprint","policyVersion",
        "evidenceEvaluatedAt","sessionAuthenticatedAt",
        "sessionVerifiedAt","sessionEvaluatedAt",
        "sessionFreshUntil","permissionEffectiveAt",
        "permissionEvaluatedAt","permissionFreshUntil",
        "issuedAt","expiresAt",
        "operationCanonical","contextCanonical"
    )
    VALUES (
        r.challenge,r.nonce,r."tenantId",r."identityId",
        r."memberId",r."membershipId",r."credentialId",
        r."credentialAnchorVersion",r."publicKeySha256",
        r."trustedCounter",r."sessionId",r."administratorGrantId",
        r."administratorGrantVersion",r."operationFingerprint",
        r."contextFingerprint",r."policyVersion",
        r."evidenceEvaluatedAt",r."sessionAuthenticatedAt",
        r."sessionVerifiedAt",r."sessionEvaluatedAt",
        r."sessionFreshUntil",r."permissionEffectiveAt",
        r."permissionEvaluatedAt",r."permissionFreshUntil",
        clock_timestamp(),clock_timestamp(),
        r."operationCanonical",r."contextCanonical"
    )
    RETURNING * INTO retained;

    RETURN jsonb_build_object(
        'challenge',retained.challenge,
        'issuedAt',to_char(
            retained."issuedAt" AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ),
        'expiresAt',to_char(
            retained."expiresAt" AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        )
    );
END;
$body$;

CREATE FUNCTION public.read_protected_administrator_challenge(
    p_challenge text,
    p_identity text,
    p_member text,
    p_membership text,
    p_session text
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
    SELECT jsonb_build_object(
        'retained',jsonb_build_object(
            'operationCanonical',c."operationCanonical",
            'operationFingerprint',c."operationFingerprint",
            'contextCanonical',c."contextCanonical",
            'contextFingerprint',c."contextFingerprint"
        ),
        'binding',jsonb_build_object(
            'challenge',c.challenge,
            'nonce',c.nonce,
            'operationFingerprint',c."operationFingerprint",
            'contextFingerprint',c."contextFingerprint",
            'credentialId',c."credentialId",
            'credentialAnchorVersion',
                c."credentialAnchorVersion",
            'policyVersion',c."policyVersion"
        ),
        'lifetime',jsonb_build_object(
            'issuedAt',to_char(
                c."issuedAt" AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
            ),
            'expiresAt',to_char(
                c."expiresAt" AT TIME ZONE 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
            )
        ),
        'consumedAt',c."consumedAt",
        'trustedCounter',c."trustedCounter"
    )
    FROM public."AdministratorOperationChallenge" c
    JOIN public."AdministratorCredentialAnchor" a
        ON a."tenantId" = c."tenantId"
        AND a."credentialId" = c."credentialId"
    WHERE c."tenantId" = 'fafo-nation'
      AND c.challenge = p_challenge
      AND c."identityId" = p_identity
      AND c."memberId" = p_member
      AND c."membershipId" = p_membership
      AND c."sessionId" = p_session
      AND c."consumedAt" IS NULL
      AND clock_timestamp() >= c."issuedAt"
      AND clock_timestamp() < c."expiresAt"
      AND a."version" = c."credentialAnchorVersion"
      AND a."publicKeySha256" = c."publicKeySha256"
      AND a."trustedCounter" = c."trustedCounter"
      AND a."revokedAt" IS NULL
      AND public.read_protected_administrator_credential(
          p_identity,p_member,p_membership,c."credentialId"
      ) IS NOT NULL;
$body$;

ALTER FUNCTION public.read_protected_administrator_credential(
    text,text,text,text
) OWNER TO nrdc_d23_executor;

ALTER FUNCTION public.create_protected_administrator_challenge(
    jsonb
) OWNER TO nrdc_d23_executor;

ALTER FUNCTION public.read_protected_administrator_challenge(
    text,text,text,text,text
) OWNER TO nrdc_d23_executor;

REVOKE ALL ON FUNCTION
    public.read_protected_administrator_credential(
        text,text,text,text
    ),
    public.create_protected_administrator_challenge(jsonb),
    public.read_protected_administrator_challenge(
        text,text,text,text,text
    )
FROM PUBLIC,nrdc_d23_administrator,nrdc_d23_founder;

GRANT EXECUTE ON FUNCTION
    public.read_protected_administrator_credential(
        text,text,text,text
    ),
    public.create_protected_administrator_challenge(jsonb),
    public.read_protected_administrator_challenge(
        text,text,text,text,text
    )
TO nrdc_d23_issuer;

COMMIT;