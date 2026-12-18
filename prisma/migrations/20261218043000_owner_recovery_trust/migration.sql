BEGIN;

-- Additive recovery persistence only.
-- This migration does not authorize registration or recovery.
-- No ordinary runtime privileges are introduced.

CREATE UNIQUE INDEX "AuthenticationIdentity_exact_owner"
ON public."AuthenticationIdentity" ("id", "memberId");

CREATE TABLE public."OwnerRecoveryTrust" (
    "tenantId" text NOT NULL,
    "trustKeyId" text NOT NULL,
    "identityId" text NOT NULL,
    "memberId" text NOT NULL,
    "membershipId" text NOT NULL,
    "publicKeyDer" bytea NOT NULL,
    "registeredAt" timestamptz NOT NULL
        DEFAULT clock_timestamp(),
    "registrationReference" text NOT NULL,
    "credentialId" text NOT NULL,
    "previousCounter" bigint NOT NULL CHECK ("previousCounter" BETWEEN 0 AND 4294967295),
    "verifiedCounter" bigint NOT NULL CHECK ("verifiedCounter" BETWEEN 0 AND 4294967295),
    "registrationEvidence" jsonb NOT NULL,
    CHECK (jsonb_typeof("registrationEvidence") = 'object'
        AND "registrationEvidence" ?& ARRAY['canonical','assertion','possession']
        AND octet_length("registrationEvidence"::text) <= 32768),
    UNIQUE ("registrationReference"),
    "revokedAt" timestamptz,
    "revocationReference" text,

    PRIMARY KEY ("tenantId", "trustKeyId"),

    UNIQUE (
        "tenantId", "trustKeyId", "identityId",
        "memberId", "membershipId"
    ),

    CHECK ("trustKeyId" ~ '^[a-f0-9]{64}$'),
    CHECK (octet_length("publicKeyDer") = 44),

    CHECK (
        substring("publicKeyDer" FROM 1 FOR 12) =
        decode('302a300506032b6570032100', 'hex')
    ),

    CHECK (
        encode(sha256("publicKeyDer"), 'hex') =
        "trustKeyId"
    ),

    CHECK (
        char_length("registrationReference")
        BETWEEN 1 AND 256
    ),

    CHECK (
        ("revokedAt" IS NULL AND
         "revocationReference" IS NULL)
        OR
        ("revokedAt" IS NOT NULL AND
         "revokedAt" >= "registeredAt" AND
         "revocationReference" IS NOT NULL AND
         char_length("revocationReference")
             BETWEEN 1 AND 256)
    ),

    FOREIGN KEY ("identityId", "memberId")
        REFERENCES public."AuthenticationIdentity"("id", "memberId")
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    FOREIGN KEY ("membershipId", "memberId", "tenantId")
        REFERENCES public."TenantMembership"(
            "id", "memberId", "tenantId"
        )
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "OwnerRecoveryTrust_active_scope"
ON public."OwnerRecoveryTrust" (
    "tenantId"
)
WHERE "revokedAt" IS NULL;

CREATE TABLE public."OwnerRecoveryExecution" (
    "tenantId" text NOT NULL,
    "authorizationId" text NOT NULL,
    "trustKeyId" text NOT NULL,
    "identityId" text NOT NULL,
    "memberId" text NOT NULL,
    "membershipId" text NOT NULL,
    "incidentId" text NOT NULL,
    "operation" text NOT NULL,
    "targetId" text NOT NULL,
    "replacementFingerprint" text,
    "authorizationCanonical" text NOT NULL,
    "authorizationDigest" text NOT NULL,
    "authorizationSignature" bytea NOT NULL,
    "issuedAt" timestamptz NOT NULL,
    "expiresAt" timestamptz NOT NULL,
    "recordedAt" timestamptz NOT NULL
        DEFAULT clock_timestamp(),
    "resultReference" text NOT NULL,

    PRIMARY KEY ("tenantId", "authorizationId"),
    UNIQUE ("tenantId", "authorizationDigest"),

    CHECK (
        "authorizationId" ~
        '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    ),

    CHECK (
        "incidentId" ~
        '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    ),

    CHECK (
        ("operation" = 'REPLACE_CREDENTIAL'
         AND char_length("targetId") BETWEEN 1 AND 1024
         AND "targetId" ~ '^[A-Za-z0-9_-]+$'
         AND "replacementFingerprint" IS NOT NULL
         AND "replacementFingerprint" ~ '^[a-f0-9]{64}$')
        OR
        ("operation" = 'RESTORE_PERMISSION_MANAGE'
         AND "targetId" ~
             '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
         AND "replacementFingerprint" IS NULL)
    ),

    CHECK (octet_length("authorizationSignature") = 64),
    CHECK ("tenantId" = 'fafo-nation'
        AND "identityId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
        AND "memberId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
        AND "membershipId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
    -- A.1 uses a compact JSON array. All string fields exclude whitespace.
    CHECK ("issuedAt" = date_trunc('milliseconds', "issuedAt")
        AND "expiresAt" = date_trunc('milliseconds', "expiresAt")
        AND "authorizationCanonical" = replace(json_build_array(
            'nrdc-owner-recovery-authorization-v1'::text,
            "tenantId","identityId","memberId","membershipId","incidentId",
            "authorizationId","trustKeyId","operation","targetId","replacementFingerprint",
            (extract(epoch FROM "issuedAt") * 1000)::bigint,
            (extract(epoch FROM "expiresAt") * 1000)::bigint
        )::text, ', ', ',')),

    CHECK (
        octet_length("authorizationCanonical")
        BETWEEN 1 AND 8192
    ),

    CHECK (
        "authorizationDigest" =
        encode(
            sha256(convert_to("authorizationCanonical", 'UTF8')),
            'hex'
        )
    ),

    CHECK (
        isfinite("issuedAt") AND
        isfinite("expiresAt") AND
        isfinite("recordedAt") AND
        "expiresAt" > "issuedAt" AND
        "expiresAt" <= "issuedAt" + interval '5 minutes' AND
        "recordedAt" >= "issuedAt" AND
        "recordedAt" < "expiresAt"
    ),

    CHECK (
        char_length("resultReference") BETWEEN 1 AND 256
    ),

    FOREIGN KEY (
        "tenantId", "trustKeyId", "identityId",
        "memberId", "membershipId"
    )
    REFERENCES public."OwnerRecoveryTrust" (
        "tenantId", "trustKeyId", "identityId",
        "memberId", "membershipId"
    )
    ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- Trigger only. Lock canonical rows without granting the private verifier
-- UPDATE on identity, grant, credential or anchor tables.
CREATE FUNCTION public.lock_owner_recovery_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog
AS $$
BEGIN
    IF TG_OP <> 'INSERT' OR TG_RELID NOT IN (
        'public."OwnerRecoveryTrust"'::regclass,'public."OwnerRecoveryExecution"'::regclass)
       OR NEW."tenantId" <> 'fafo-nation' THEN
        RAISE EXCEPTION 'Invalid recovery boundary';
    END IF;
    PERFORM 1 FROM public."CommunityMembershipNumber" n
    JOIN public."TenantMembership" m ON m.id=n."membershipId"
        AND m."memberId"=n."memberId" AND m."tenantId"=n."tenantId"
    JOIN public."AuthenticationIdentity" i ON i."memberId"=m."memberId"
    JOIN public."User" u ON u.id=m."memberId"
    JOIN public."Tenant" t ON t.id=m."tenantId"
    WHERE n."memberNumber"=1 AND m."tenantId"=NEW."tenantId"
      AND i.id=NEW."identityId" AND u.id=NEW."memberId" AND m.id=NEW."membershipId"
      AND i.status='ACTIVE' AND i."revokedAt" IS NULL AND i."revocationReason" IS NULL
      AND m.status='ACTIVE' AND u.status='ACTIVE' AND t.status='ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL AND m."suspensionReason" IS NULL
      AND u."suspensionEffectiveAt" IS NULL AND u."suspensionReason" IS NULL
      AND t."suspensionEffectiveAt" IS NULL AND t."suspensionReason" IS NULL
    FOR SHARE OF n,m,i,u,t;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive recovery owner'; END IF;

    IF TG_TABLE_NAME = 'OwnerRecoveryExecution' THEN
        PERFORM 1 FROM public."OwnerRecoveryTrust" r
        WHERE r."tenantId"=NEW."tenantId" AND r."trustKeyId"=NEW."trustKeyId"
          AND r."revokedAt" IS NULL AND r."registeredAt" <= NEW."issuedAt"
        FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Inactive recovery trust'; END IF;
        NEW."recordedAt" := clock_timestamp();
        RETURN NEW;
    END IF;

    PERFORM 1 FROM public."TenantPermissionGrant" g
    JOIN public."TenantPermissionGrantEvent" e
      ON e."tenantId"=g."tenantId" AND e."grantId"=g.id AND e.version=0
    WHERE g."tenantId"=NEW."tenantId" AND g."memberId"=NEW."memberId"
      AND g."membershipId"=NEW."membershipId" AND g.permission='permission.manage'
      AND g.id='initial-permission-manage-v1' AND g.state='ACTIVE' AND g.version=0
      AND e.action='ISSUE' AND e."operationId"='initial-administrator-commissioning-v1'
      AND e."authorityReference"='offline-database-owner-v1' AND e."subjectId"=NEW."memberId"
    FOR SHARE OF g,e;
    IF NOT FOUND THEN RAISE EXCEPTION 'Founder grant required'; END IF;

    PERFORM 1 FROM public."FounderWebAuthnCredential" c
    JOIN public."AdministratorCredentialAnchor" a ON a."credentialId"=c.id
      AND a."tenantId"=c."tenantId" AND a."identityId"=c."identityId"
      AND a."memberId"=c."memberId" AND a."membershipId"=c."membershipId"
    WHERE c.id=NEW."credentialId" AND c."tenantId"=NEW."tenantId"
      AND c."identityId"=NEW."identityId" AND c."memberId"=NEW."memberId"
      AND c."membershipId"=NEW."membershipId" AND c."revokedAt" IS NULL
      AND a."revokedAt" IS NULL AND a.version=0
      AND a."publicKeySha256"=encode(sha256(c."publicKey"),'hex')
      AND a."trustedCounter"=NEW."previousCounter"
    FOR UPDATE OF a FOR SHARE OF c;
    IF NOT FOUND THEN RAISE EXCEPTION 'Founder credential required'; END IF;
    UPDATE public."AdministratorCredentialAnchor"
       SET "trustedCounter"=NEW."verifiedCounter"
     WHERE "tenantId"=NEW."tenantId" AND "credentialId"=NEW."credentialId"
       AND "trustedCounter"=NEW."previousCounter";
    IF NOT FOUND THEN RAISE EXCEPTION 'Anchor counter conflict'; END IF;
    RETURN NEW;
END;
$$;

-- Only advance the anchor for an actual inserted row, never ON CONFLICT DO NOTHING.
CREATE TRIGGER owner_recovery_registration_scope AFTER INSERT ON public."OwnerRecoveryTrust"
FOR EACH ROW EXECUTE FUNCTION public.lock_owner_recovery_scope();
CREATE TRIGGER owner_recovery_execution_scope BEFORE INSERT ON public."OwnerRecoveryExecution"
FOR EACH ROW EXECUTE FUNCTION public.lock_owner_recovery_scope();

CREATE FUNCTION public.guard_owner_recovery_trust()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $$
BEGIN
    IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
        RAISE EXCEPTION 'Recovery trust history is immutable';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."revokedAt" IS NOT NULL OR
           NEW."revocationReference" IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid initial recovery trust';
        END IF;

        NEW."registeredAt" := clock_timestamp();

        RETURN NEW;
    END IF;

    IF OLD."revokedAt" IS NOT NULL OR
       NEW."revokedAt" IS NULL OR
       NEW."revocationReference" IS NULL OR
       (to_jsonb(NEW) - 'revokedAt' - 'revocationReference')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'revokedAt' - 'revocationReference')
    THEN
        RAISE EXCEPTION 'Invalid recovery trust transition';
    END IF;

    NEW."revokedAt" := clock_timestamp();

    RETURN NEW;
END;
$$;

CREATE FUNCTION public.prevent_owner_recovery_history_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'Recovery execution history is immutable';
END;
$$;

CREATE TRIGGER owner_recovery_trust_guard
BEFORE INSERT OR UPDATE OR DELETE
ON public."OwnerRecoveryTrust"
FOR EACH ROW
EXECUTE FUNCTION public.guard_owner_recovery_trust();

CREATE TRIGGER owner_recovery_trust_no_truncate
BEFORE TRUNCATE
ON public."OwnerRecoveryTrust"
FOR EACH STATEMENT
EXECUTE FUNCTION public.guard_owner_recovery_trust();

CREATE TRIGGER owner_recovery_execution_immutable
BEFORE UPDATE OR DELETE
ON public."OwnerRecoveryExecution"
FOR EACH ROW
EXECUTE FUNCTION public.prevent_owner_recovery_history_change();

-- Fail closed until Unit B can prove a reciprocal same-transaction mutation.
CREATE CONSTRAINT TRIGGER owner_recovery_requires_mutation
AFTER INSERT ON public."OwnerRecoveryExecution"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.prevent_owner_recovery_history_change();

CREATE TRIGGER owner_recovery_execution_no_truncate
BEFORE TRUNCATE
ON public."OwnerRecoveryExecution"
FOR EACH STATEMENT
EXECUTE FUNCTION public.prevent_owner_recovery_history_change();

REVOKE ALL ON TABLE
    public."OwnerRecoveryTrust",
    public."OwnerRecoveryExecution"
FROM PUBLIC;

REVOKE ALL ON FUNCTION
    public.lock_owner_recovery_scope(),
    public.guard_owner_recovery_trust(),
    public.prevent_owner_recovery_history_change()
FROM PUBLIC;

ALTER TABLE public."OwnerRecoveryTrust"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."OwnerRecoveryTrust"
    FORCE ROW LEVEL SECURITY;

ALTER TABLE public."OwnerRecoveryExecution"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."OwnerRecoveryExecution"
    FORCE ROW LEVEL SECURITY;

-- Refuse inherited installation defaults, including TRUNCATE and EXECUTE
-- which are not protected by row security.
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.oid IN ('public."OwnerRecoveryTrust"'::regclass,
                        'public."OwnerRecoveryExecution"'::regclass)
          AND a.grantee <> c.relowner
    ) OR EXISTS (
        SELECT FROM pg_proc p, LATERAL aclexplode(p.proacl) a
        WHERE p.oid IN ('public.lock_owner_recovery_scope()'::regprocedure,
                        'public.guard_owner_recovery_trust()'::regprocedure,
                        'public.prevent_owner_recovery_history_change()'::regprocedure)
          AND a.grantee <> p.proowner
    ) THEN RAISE EXCEPTION 'Unexpected default recovery grants'; END IF;
END;
$$;

COMMIT;
