
-- Transaction-scoped laboratory privilege candidate.
-- Not a production commissioning script.

CREATE ROLE nrdc_d23_executor
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE nrdc_d23_issuer
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE nrdc_d23_founder
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE nrdc_d23_administrator
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO
    nrdc_d23_executor,
    nrdc_d23_issuer,
    nrdc_d23_founder,
    nrdc_d23_administrator;

REVOKE ALL ON TABLE
    public."AdministratorCredentialAnchor",
    public."AdministratorOperationChallenge",
    public."AdministratorOperationProof"
FROM PUBLIC,
    nrdc_d23_issuer,
    nrdc_d23_founder,
    nrdc_d23_administrator;

-- Only the non-login execution owner can access the protected
-- persistence tables through the fixed issuance function.

GRANT SELECT ON
    public."AdministratorCredentialAnchor",
    public."AdministratorOperationChallenge"
TO nrdc_d23_executor;

GRANT UPDATE ("trustedCounter")
ON public."AdministratorCredentialAnchor"
TO nrdc_d23_executor;

GRANT UPDATE ("consumedAt")
ON public."AdministratorOperationChallenge"
TO nrdc_d23_executor;

GRANT INSERT (
    "proofId","secretDigest","challenge",
    "operationCanonical","operationFingerprint",
    "verifiedCounter","policyVersion",
    "issuedAt","expiresAt","issuanceTransactionMarker"
)
ON public."AdministratorOperationProof"
TO nrdc_d23_executor;

GRANT SELECT ("proofId","issuedAt","expiresAt")
ON public."AdministratorOperationProof"
TO nrdc_d23_executor;

-- Exact historical authority columns used by the existing guards.

GRANT SELECT (
    "id","identityId","memberId","membershipId",
    "tenantId","publicKey","revokedAt"
)
ON public."FounderWebAuthnCredential"
TO nrdc_d23_executor;

GRANT SELECT (
    "id","memberId","provider","providerSubject",
    "status","revokedAt","revocationReason"
)
ON public."AuthenticationIdentity"
TO nrdc_d23_executor;

GRANT SELECT (
    "id","memberId","tenantId","status",
    "suspensionEffectiveAt","suspensionReason"
)
ON public."TenantMembership"
TO nrdc_d23_executor;

GRANT SELECT (
    "id","status","suspensionEffectiveAt","suspensionReason"
)
ON public."User", public."Tenant"
TO nrdc_d23_executor;

GRANT SELECT (
    "tenantId","id","memberId","membershipId",
    "permission","state","version","issuedAt",
    "revokedAt","revocationReference"
)
ON public."TenantPermissionGrant"
TO nrdc_d23_executor;

-- PostgreSQL row-locking queries require UPDATE privilege
-- on at least one column of each locked table.
-- These lock-support privileges belong ONLY to the non-login
-- executor, never the issuer or ordinary application roles.

GRANT UPDATE ("id")
ON public."FounderWebAuthnCredential",
   public."AuthenticationIdentity",
   public."TenantMembership",
   public."User",
   public."Tenant",
   public."TenantPermissionGrant"
TO nrdc_d23_executor;

ALTER TABLE public."AdministratorCredentialAnchor"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AdministratorCredentialAnchor"
    FORCE ROW LEVEL SECURITY;

ALTER TABLE public."AdministratorOperationChallenge"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AdministratorOperationChallenge"
    FORCE ROW LEVEL SECURITY;

ALTER TABLE public."AdministratorOperationProof"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AdministratorOperationProof"
    FORCE ROW LEVEL SECURITY;

CREATE POLICY d23_anchor_read
ON public."AdministratorCredentialAnchor"
FOR SELECT TO nrdc_d23_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d23_anchor_counter
ON public."AdministratorCredentialAnchor"
FOR UPDATE TO nrdc_d23_executor
USING (
    "tenantId" = 'fafo-nation'
    AND "revokedAt" IS NULL
)
WITH CHECK (
    "tenantId" = 'fafo-nation'
    AND "revokedAt" IS NULL
);

CREATE POLICY d23_challenge_read
ON public."AdministratorOperationChallenge"
FOR SELECT TO nrdc_d23_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d23_challenge_consume
ON public."AdministratorOperationChallenge"
FOR UPDATE TO nrdc_d23_executor
USING ("tenantId" = 'fafo-nation')
WITH CHECK ("tenantId" = 'fafo-nation');

CREATE POLICY d23_proof_insert
ON public."AdministratorOperationProof"
FOR INSERT TO nrdc_d23_executor
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" =
            "AdministratorOperationProof"."challenge"
          AND c."tenantId" = 'fafo-nation'
    )
);

CREATE POLICY d23_proof_receipt
ON public."AdministratorOperationProof"
FOR SELECT TO nrdc_d23_executor
USING (
    EXISTS (
        SELECT 1
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" =
            "AdministratorOperationProof"."challenge"
          AND c."tenantId" = 'fafo-nation'
    )
);

-- Reuse the exact existing atomic function body.
-- Change only its execution ownership and access boundary.

ALTER FUNCTION public.persist_administrator_operation_proof(
    text,text,text,bigint,bigint,text,text,timestamptz,timestamptz
)
OWNER TO nrdc_d23_executor;

ALTER FUNCTION public.persist_administrator_operation_proof(
    text,text,text,bigint,bigint,text,text,timestamptz,timestamptz
)
SECURITY DEFINER;

REVOKE ALL ON FUNCTION
public.persist_administrator_operation_proof(
    text,text,text,bigint,bigint,text,text,timestamptz,timestamptz
)
FROM PUBLIC,
     nrdc_d23_founder,
     nrdc_d23_administrator;

GRANT EXECUTE ON FUNCTION
public.persist_administrator_operation_proof(
    text,text,text,bigint,bigint,text,text,timestamptz,timestamptz
)
TO nrdc_d23_issuer;
