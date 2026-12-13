-- Founder WebAuthn restricted runtime commissioning policy.
-- Execute separately from portable Prisma migrations.
-- Requires independently authorized database-owner execution.

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $guard$
BEGIN
    IF current_database() <> 'neondb'
       OR NOT EXISTS (
           SELECT 1 FROM pg_roles
           WHERE rolname = 'fafo_founder_runtime'
             AND NOT rolsuper
             AND NOT rolcreatedb
             AND NOT rolcreaterole
             AND NOT rolinherit
             AND NOT rolbypassrls
       )
       OR EXISTS (
           SELECT 1 FROM pg_auth_members
           WHERE member = 'fafo_founder_runtime'::regrole
       )
       OR has_schema_privilege(
           'fafo_founder_runtime','public','CREATE'
       )
    THEN
        RAISE EXCEPTION 'Runtime commissioning guard failed';
    END IF;
END
$guard$;

ALTER TABLE public."FounderWebAuthnCredential"
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."FounderWebAuthnChallenge"
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public."FounderWebAuthnCredential"
FROM PUBLIC;

REVOKE ALL ON TABLE public."FounderWebAuthnChallenge"
FROM PUBLIC;

GRANT SELECT ON public."FounderWebAuthnCredential"
TO fafo_founder_runtime;

GRANT INSERT (
    "id","identityId","membershipId","memberId",
    "tenantId","publicKey","counter","createdAt"
)
ON public."FounderWebAuthnCredential"
TO fafo_founder_runtime;

GRANT UPDATE ("counter","lastUsedAt")
ON public."FounderWebAuthnCredential"
TO fafo_founder_runtime;

GRANT SELECT ON public."FounderWebAuthnChallenge"
TO fafo_founder_runtime;

GRANT INSERT, UPDATE
ON public."FounderWebAuthnChallenge"
TO fafo_founder_runtime;

CREATE POLICY founder_device_read ON public."FounderWebAuthnCredential"
FOR SELECT TO fafo_founder_runtime USING (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnCredential"."identityId"
      AND m."id" = "FounderWebAuthnCredential"."membershipId"
      AND m."memberId" = "FounderWebAuthnCredential"."memberId"
      AND m."tenantId" = "FounderWebAuthnCredential"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
)
);

CREATE POLICY founder_device_insert ON public."FounderWebAuthnCredential"
FOR INSERT TO fafo_founder_runtime WITH CHECK (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnCredential"."identityId"
      AND m."id" = "FounderWebAuthnCredential"."membershipId"
      AND m."memberId" = "FounderWebAuthnCredential"."memberId"
      AND m."tenantId" = "FounderWebAuthnCredential"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
) AND "revokedAt" IS NULL AND "lastUsedAt" IS NULL
);

CREATE POLICY founder_device_update ON public."FounderWebAuthnCredential"
FOR UPDATE TO fafo_founder_runtime USING (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnCredential"."identityId"
      AND m."id" = "FounderWebAuthnCredential"."membershipId"
      AND m."memberId" = "FounderWebAuthnCredential"."memberId"
      AND m."tenantId" = "FounderWebAuthnCredential"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
) AND "revokedAt" IS NULL
) WITH CHECK (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnCredential"."identityId"
      AND m."id" = "FounderWebAuthnCredential"."membershipId"
      AND m."memberId" = "FounderWebAuthnCredential"."memberId"
      AND m."tenantId" = "FounderWebAuthnCredential"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
) AND "revokedAt" IS NULL
);

CREATE POLICY founder_device_read ON public."FounderWebAuthnChallenge"
FOR SELECT TO fafo_founder_runtime USING (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnChallenge"."identityId"
      AND m."id" = "FounderWebAuthnChallenge"."membershipId"
      AND m."memberId" = "FounderWebAuthnChallenge"."memberId"
      AND m."tenantId" = "FounderWebAuthnChallenge"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
)
);

CREATE POLICY founder_device_insert ON public."FounderWebAuthnChallenge"
FOR INSERT TO fafo_founder_runtime WITH CHECK (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnChallenge"."identityId"
      AND m."id" = "FounderWebAuthnChallenge"."membershipId"
      AND m."memberId" = "FounderWebAuthnChallenge"."memberId"
      AND m."tenantId" = "FounderWebAuthnChallenge"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
)
);

CREATE POLICY founder_device_update ON public."FounderWebAuthnChallenge"
FOR UPDATE TO fafo_founder_runtime USING (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnChallenge"."identityId"
      AND m."id" = "FounderWebAuthnChallenge"."membershipId"
      AND m."memberId" = "FounderWebAuthnChallenge"."memberId"
      AND m."tenantId" = "FounderWebAuthnChallenge"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
)
) WITH CHECK (
EXISTS (
    SELECT 1
    FROM public."AuthenticationIdentity" i
    JOIN public."TenantMembership" m
      ON m."memberId" = i."memberId"
    JOIN public."CommunityMembershipNumber" n
      ON n."membershipId" = m."id"
      AND n."memberId" = m."memberId"
      AND n."tenantId" = m."tenantId"
    JOIN public."User" u ON u."id" = m."memberId"
    JOIN public."Tenant" t ON t."id" = m."tenantId"
    WHERE i."id" = "FounderWebAuthnChallenge"."identityId"
      AND m."id" = "FounderWebAuthnChallenge"."membershipId"
      AND m."memberId" = "FounderWebAuthnChallenge"."memberId"
      AND m."tenantId" = "FounderWebAuthnChallenge"."tenantId"
      AND m."tenantId" = 'fafo-nation'
      AND n."memberNumber" = 1
      AND i."status" = 'ACTIVE'
      AND i."revokedAt" IS NULL
      AND i."revocationReason" IS NULL
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionReason" IS NULL
)
);

DO $verify$
BEGIN
    IF has_table_privilege(
           'fafo_founder_runtime',
           'public."FounderWebAuthnCredential"',
           'DELETE,TRUNCATE,TRIGGER'
       )
       OR has_table_privilege(
           'fafo_founder_runtime',
           'public."FounderWebAuthnChallenge"',
           'DELETE,TRUNCATE,TRIGGER'
       )
       OR has_column_privilege(
           'fafo_founder_runtime',
           'public."FounderWebAuthnCredential"',
           'revokedAt','UPDATE'
       )
       OR has_column_privilege(
           'fafo_founder_runtime',
           'public."FounderWebAuthnCredential"',
           'publicKey','UPDATE'
       )
       OR has_column_privilege(
           'fafo_founder_runtime',
           'public."FounderWebAuthnCredential"',
           'identityId','UPDATE'
       )
    THEN
        RAISE EXCEPTION 'Excessive device runtime privileges';
    END IF;
END
$verify$;

COMMIT;