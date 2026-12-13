BEGIN;

CREATE TABLE public."FounderWebAuthnCredential" (
    "id" TEXT PRIMARY KEY,
    "identityId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL CHECK ("counter" BETWEEN 0 AND 4294967295),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "lastUsedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CHECK (
      char_length("id") BETWEEN 1 AND 1024
      AND "id" ~ '^[A-Za-z0-9_-]+$'
    ),
    CHECK (octet_length("publicKey") BETWEEN 1 AND 8192),
    CHECK ("lastUsedAt" IS NULL OR "lastUsedAt" >= "createdAt"),
    CHECK ("revokedAt" IS NULL OR "revokedAt" >= "createdAt"),

    FOREIGN KEY ("identityId")
        REFERENCES public."AuthenticationIdentity"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    FOREIGN KEY ("membershipId","memberId","tenantId")
        REFERENCES public."TenantMembership"("id","memberId","tenantId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "FounderWebAuthnCredential_identityId_revokedAt_idx"
ON public."FounderWebAuthnCredential" ("identityId","revokedAt");

CREATE TABLE public."FounderWebAuthnChallenge" (
    "identityId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "challenge" TEXT NOT NULL UNIQUE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    "verifiedAt" TIMESTAMPTZ(3),
    "verifiedCredentialId" TEXT,
    "firstFactorVerifiedAt" TIMESTAMPTZ(3),
    "verificationReference" TEXT,

    CHECK (
        ("verifiedAt" IS NULL
         AND "verifiedCredentialId" IS NULL
         AND "firstFactorVerifiedAt" IS NULL
         AND "verificationReference" IS NULL)
        OR
        ("verifiedAt" IS NOT NULL
         AND "verifiedCredentialId" IS NOT NULL
         AND "firstFactorVerifiedAt" IS NOT NULL
         AND "verificationReference" IS NOT NULL
         AND "purpose" = 'AUTHENTICATE'
         AND "consumedAt" IS NOT NULL
         AND "verifiedAt" >= "consumedAt"
         AND "verifiedAt" < "expiresAt"
         AND "firstFactorVerifiedAt" <= "verifiedAt"
         AND "verificationReference" ~ '^[a-f0-9]{64}$')
    ),

    PRIMARY KEY ("identityId","purpose"),
    CHECK ("purpose" IN ('ENROLL','AUTHENTICATE')),
    CHECK ("sessionId" ~ '^sess_[A-Za-z0-9_-]+$'),
    CHECK ("challenge" ~ '^[A-Za-z0-9_-]{43,128}$'),
    CHECK ("expiresAt" > "createdAt"),
    CHECK ("expiresAt" <= "createdAt" + INTERVAL '120 seconds'),
    CHECK ("consumedAt" IS NULL OR
        ("consumedAt" >= "createdAt" AND "consumedAt" < "expiresAt")),

    FOREIGN KEY ("identityId")
        REFERENCES public."AuthenticationIdentity"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    FOREIGN KEY ("membershipId","memberId","tenantId")
        REFERENCES public."TenantMembership"("id","memberId","tenantId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

REVOKE ALL ON TABLE public."FounderWebAuthnCredential" FROM PUBLIC;
REVOKE ALL ON TABLE public."FounderWebAuthnChallenge" FROM PUBLIC;

COMMIT;
