BEGIN;

DO $$
DECLARE
  actual_columns text[];
BEGIN
  IF to_regtype('public."MemberStatus"') IS NOT NULL THEN
    RAISE EXCEPTION 'MOD-0036 precondition failed: MemberStatus already exists';
  END IF;

  IF to_regclass('public."User"') IS NOT NULL THEN
    SELECT array_agg(column_name ORDER BY column_name)
      INTO actual_columns
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'User';

    IF actual_columns IS DISTINCT FROM ARRAY[
      'callsign', 'createdAt', 'email', 'firstName', 'id', 'lastName', 'phone', 'role', 'updatedAt'
    ]::text[] THEN
      RAISE EXCEPTION 'MOD-0036 precondition failed: unsupported legacy User columns';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."User"'::regclass AND conname = 'User_pkey' AND contype = 'p')
      OR NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = 'public."User_email_key"'::regclass AND indisunique)
      OR NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = 'public."User_callsign_key"'::regclass AND indisunique) THEN
      RAISE EXCEPTION 'MOD-0036 precondition failed: unsupported legacy User constraints';
    END IF;

    IF EXISTS (SELECT 1 FROM "User" WHERE length(btrim("id")) = 0 OR "id" <> btrim("id")) THEN
      RAISE EXCEPTION 'MOD-0036 precondition failed: invalid legacy memberId';
    END IF;
  END IF;
END $$;

CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

DO $$
BEGIN
  IF to_regclass('public."User"') IS NULL THEN
    CREATE TABLE "User" (
      "id" TEXT NOT NULL,
      "email" TEXT NOT NULL,
      "firstName" TEXT,
      "lastName" TEXT,
      "callsign" TEXT,
      "phone" TEXT,
      "status" "MemberStatus" NOT NULL,
      "provisioningReference" TEXT NOT NULL,
      "suspensionEffectiveAt" TIMESTAMP(3),
      "suspensionReason" TEXT,
      "role" TEXT NOT NULL DEFAULT 'MEMBER',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "User_pkey" PRIMARY KEY ("id")
    );
  ELSE
    ALTER TABLE "User"
      ADD COLUMN "status" "MemberStatus",
      ADD COLUMN "provisioningReference" TEXT,
      ADD COLUMN "suspensionEffectiveAt" TIMESTAMP(3),
      ADD COLUMN "suspensionReason" TEXT;

    UPDATE "User"
       SET "status" = 'SUSPENDED',
           "provisioningReference" = 'migration://nrdc-mod-0036/legacy-user',
           "suspensionEffectiveAt" = CURRENT_TIMESTAMP,
           "suspensionReason" = 'Legacy User requires explicit canonical Member qualification';

    ALTER TABLE "User"
      ALTER COLUMN "status" SET NOT NULL,
      ALTER COLUMN "provisioningReference" SET NOT NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "User_callsign_key" ON "User"("callsign");

ALTER TABLE "User"
  ADD CONSTRAINT "User_id_nonempty" CHECK (length("id") > 0 AND "id" = btrim("id")),
  ADD CONSTRAINT "User_provisioning_reference_nonempty" CHECK (length(btrim("provisioningReference")) > 0),
  ADD CONSTRAINT "User_suspension_provenance" CHECK (
    ("status" = 'ACTIVE' AND "suspensionEffectiveAt" IS NULL AND "suspensionReason" IS NULL)
    OR
    ("status" = 'SUSPENDED' AND "suspensionEffectiveAt" IS NOT NULL AND length(btrim("suspensionReason")) > 0)
  );

CREATE INDEX "User_status_updatedAt_idx" ON "User"("status", "updatedAt");

COMMIT;
