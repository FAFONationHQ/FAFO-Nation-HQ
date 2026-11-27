BEGIN;

DO $$
BEGIN
  IF to_regtype('public."AuthenticationIdentityStatus"') IS NOT NULL
    OR to_regclass('public."AuthenticationIdentity"') IS NOT NULL THEN
    RAISE EXCEPTION 'MOD-0042 precondition failed: AuthenticationIdentity authority already exists';
  END IF;

  IF to_regclass('public."User"') IS NULL THEN
    RAISE EXCEPTION 'MOD-0042 precondition failed: canonical User authority is absent';
  END IF;
END $$;

CREATE TYPE "AuthenticationIdentityStatus" AS ENUM ('ACTIVE', 'REVOKED');

CREATE TABLE "AuthenticationIdentity" (
  "id" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "providerSubject" TEXT NOT NULL,
  "status" "AuthenticationIdentityStatus" NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL,
  "verificationReference" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revocationReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthenticationIdentity_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuthenticationIdentity_id_nonempty" CHECK (
    length("id") BETWEEN 1 AND 255 AND "id" = btrim("id")
  ),
  CONSTRAINT "AuthenticationIdentity_provider_key" CHECK (
    length("provider") BETWEEN 1 AND 100
    AND "provider" = btrim("provider")
    AND "provider" ~ '^[a-z0-9][a-z0-9._-]*$'
  ),
  CONSTRAINT "AuthenticationIdentity_provider_subject" CHECK (
    length("providerSubject") BETWEEN 1 AND 255
    AND length(btrim("providerSubject")) > 0
    AND "providerSubject" = btrim("providerSubject")
  ),
  CONSTRAINT "AuthenticationIdentity_verification_reference" CHECK (
    length("verificationReference") BETWEEN 1 AND 500
    AND "verificationReference" = btrim("verificationReference")
  ),
  CONSTRAINT "AuthenticationIdentity_lifecycle_evidence" CHECK (
    ("status" = 'ACTIVE' AND "revokedAt" IS NULL AND "revocationReason" IS NULL)
    OR
    ("status" = 'REVOKED' AND "revokedAt" IS NOT NULL
      AND length("revocationReason") BETWEEN 1 AND 500
      AND "revocationReason" = btrim("revocationReason"))
  )
);

CREATE UNIQUE INDEX "AuthenticationIdentity_provider_providerSubject_key"
  ON "AuthenticationIdentity"("provider", "providerSubject");

CREATE INDEX "AuthenticationIdentity_memberId_status_idx"
  ON "AuthenticationIdentity"("memberId", "status");

ALTER TABLE "AuthenticationIdentity"
  ADD CONSTRAINT "AuthenticationIdentity_memberId_fkey"
  FOREIGN KEY ("memberId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
