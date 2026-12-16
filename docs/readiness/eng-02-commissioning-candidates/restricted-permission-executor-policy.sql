-- Laboratory-only privilege candidate.
-- Requires separate commissioning and historical-role reconciliation.

CREATE ROLE nrdc_d29_permission_executor
    NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOINHERIT NOREPLICATION NOBYPASSRLS;

GRANT USAGE ON SCHEMA public
TO nrdc_d29_permission_executor;

GRANT SELECT ON
    public."AdministratorCredentialAnchor",
    public."AdministratorOperationChallenge",
    public."AdministratorOperationProof"
TO nrdc_d29_permission_executor;

-- Lock-support privileges only on anchor and challenge.
-- RLS below prohibits actual updates to either table.

GRANT UPDATE ("trustedCounter")
ON public."AdministratorCredentialAnchor"
TO nrdc_d29_permission_executor;

GRANT UPDATE ("consumedAt")
ON public."AdministratorOperationChallenge"
TO nrdc_d29_permission_executor;

GRANT UPDATE ("consumedAt")
ON public."AdministratorOperationProof"
TO nrdc_d29_permission_executor;

CREATE POLICY d29_anchor_read
ON public."AdministratorCredentialAnchor"
FOR SELECT TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d29_anchor_lock
ON public."AdministratorCredentialAnchor"
FOR UPDATE TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation')
WITH CHECK (false);

CREATE POLICY d29_challenge_read
ON public."AdministratorOperationChallenge"
FOR SELECT TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d29_challenge_lock
ON public."AdministratorOperationChallenge"
FOR UPDATE TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation')
WITH CHECK (false);

CREATE POLICY d29_proof_read
ON public."AdministratorOperationProof"
FOR SELECT TO nrdc_d29_permission_executor
USING (
    EXISTS (
        SELECT 1
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" =
            "AdministratorOperationProof"."challenge"
          AND c."tenantId" = 'fafo-nation'
    )
);

CREATE POLICY d29_proof_consume
ON public."AdministratorOperationProof"
FOR UPDATE TO nrdc_d29_permission_executor
USING (
    "consumedAt" IS NULL
    AND EXISTS (
        SELECT 1
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" =
            "AdministratorOperationProof"."challenge"
          AND c."tenantId" = 'fafo-nation'
    )
)
WITH CHECK (
    "consumedAt" IS NOT NULL
    AND EXISTS (
        SELECT 1
        FROM public."AdministratorOperationChallenge" c
        WHERE c."challenge" =
            "AdministratorOperationProof"."challenge"
          AND c."tenantId" = 'fafo-nation'
    )
);

GRANT SELECT (
    "id","identityId","memberId","membershipId",
    "tenantId","publicKey","revokedAt"
)
ON public."FounderWebAuthnCredential"
TO nrdc_d29_permission_executor;

GRANT SELECT (
    "id","memberId","provider","providerSubject",
    "status","revokedAt","revocationReason"
)
ON public."AuthenticationIdentity"
TO nrdc_d29_permission_executor;

GRANT SELECT (
    "id","memberId","tenantId","status",
    "suspensionEffectiveAt","suspensionReason"
)
ON public."TenantMembership"
TO nrdc_d29_permission_executor;

GRANT SELECT (
    "id","status","suspensionEffectiveAt","suspensionReason"
)
ON public."User",public."Tenant"
TO nrdc_d29_permission_executor;

GRANT UPDATE ("id")
ON public."FounderWebAuthnCredential",
   public."AuthenticationIdentity",
   public."TenantMembership",
   public."User",
   public."Tenant"
TO nrdc_d29_permission_executor;

-- Historical permission tables remain the authoritative
-- grant and audit persistence mechanism.

REVOKE ALL ON
    public."TenantPermissionGrant",
    public."TenantPermissionGrantEvent"
FROM PUBLIC,
    nrdc_d23_issuer,
    nrdc_d23_founder,
    nrdc_d23_administrator;

GRANT SELECT ON
    public."TenantPermissionGrant",
    public."TenantPermissionGrantEvent"
TO nrdc_d29_permission_executor;

GRANT INSERT (
    "tenantId","id","memberId","membershipId",
    "permission","state","version",
    "issuedAt","issuanceReference"
)
ON public."TenantPermissionGrant"
TO nrdc_d29_permission_executor;

GRANT UPDATE (
    "state","version","revokedAt","revocationReference"
)
ON public."TenantPermissionGrant"
TO nrdc_d29_permission_executor;

GRANT INSERT (
    "tenantId","grantId","version","action",
    "operationId","subjectId","evidenceReference",
    "authorityReference","recordedAt"
)
ON public."TenantPermissionGrantEvent"
TO nrdc_d29_permission_executor;

ALTER TABLE public."TenantPermissionGrant"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."TenantPermissionGrant"
    FORCE ROW LEVEL SECURITY;

ALTER TABLE public."TenantPermissionGrantEvent"
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."TenantPermissionGrantEvent"
    FORCE ROW LEVEL SECURITY;

-- Preserve the separate issuer owner's existing authority
-- reads and lock support under the new tenant boundary.

CREATE POLICY d29_issuer_grant_read
ON public."TenantPermissionGrant"
FOR SELECT TO nrdc_d23_executor
USING (
    "tenantId" = 'fafo-nation'
    AND "permission" = 'permission.manage'
);

CREATE POLICY d29_issuer_grant_lock
ON public."TenantPermissionGrant"
FOR UPDATE TO nrdc_d23_executor
USING (
    "tenantId" = 'fafo-nation'
    AND "permission" = 'permission.manage'
)
WITH CHECK (false);

CREATE POLICY d29_executor_grant_read
ON public."TenantPermissionGrant"
FOR SELECT TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d29_executor_grant_issue
ON public."TenantPermissionGrant"
FOR INSERT TO nrdc_d29_permission_executor
WITH CHECK (
    "tenantId" = 'fafo-nation'
    AND "permission" NOT IN (
        'permission.manage','system.administer'
    )
    AND "state" = 'ACTIVE'
    AND "version" = 0
    AND "issuanceReference" ~
        '^administrator-proof:[a-f0-9]{64}$'
);

CREATE POLICY d29_executor_grant_revoke
ON public."TenantPermissionGrant"
FOR UPDATE TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation')
WITH CHECK (
    "tenantId" = 'fafo-nation'
    AND "permission" NOT IN (
        'permission.manage','system.administer'
    )
    AND "state" = 'REVOKED'
    AND "version" = 1
    AND "revocationReference" ~
        '^administrator-proof:[a-f0-9]{64}$'
);

CREATE POLICY d29_executor_event_read
ON public."TenantPermissionGrantEvent"
FOR SELECT TO nrdc_d29_permission_executor
USING ("tenantId" = 'fafo-nation');

CREATE POLICY d29_executor_event_insert
ON public."TenantPermissionGrantEvent"
FOR INSERT TO nrdc_d29_permission_executor
WITH CHECK (
    "tenantId" = 'fafo-nation'
    AND "evidenceReference" ~
        '^administrator-proof:[a-f0-9]{64}$'
);

GRANT EXECUTE ON FUNCTION
public.lock_administrator_operation_proof(
    text,text,text,text
)
TO nrdc_d29_permission_executor;

ALTER FUNCTION public.execute_administrator_operation_proof(
    text,text,text,text
)
OWNER TO nrdc_d29_permission_executor;

ALTER FUNCTION public.execute_administrator_operation_proof(
    text,text,text,text
)
SECURITY DEFINER;

REVOKE ALL ON FUNCTION
public.execute_administrator_operation_proof(
    text,text,text,text
)
FROM PUBLIC,
    nrdc_d23_issuer,
    nrdc_d23_founder,
    nrdc_d23_executor;

GRANT EXECUTE ON FUNCTION
public.execute_administrator_operation_proof(
    text,text,text,text
)
TO nrdc_d23_administrator;

-- No direct table mutation grants to any login runtime.
-- No membership in either non-login execution owner.