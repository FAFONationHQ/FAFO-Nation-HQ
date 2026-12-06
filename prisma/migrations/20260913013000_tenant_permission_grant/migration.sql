BEGIN;

CREATE UNIQUE INDEX "TenantMembership_exact_scope_key"
ON "TenantMembership" ("id", "memberId", "tenantId");

CREATE TABLE "TenantPermissionGrant" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "permission" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "issuanceReference" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revocationReference" TEXT,

  PRIMARY KEY ("tenantId", "id"),

  CONSTRAINT "TenantPermissionGrant_membership_fkey"
  FOREIGN KEY ("membershipId", "memberId", "tenantId")
  REFERENCES "TenantMembership" ("id", "memberId", "tenantId")
  ON DELETE RESTRICT ON UPDATE RESTRICT,

  CHECK ("id" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  CHECK ("issuanceReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),

  CHECK ("permission" IN (
    'member.profile.read-self',
    'member.profile.write-self',
    'member.preferences.write-self',
    'deployment.review',
    'deployment.publish',
    'media.publish',
    'community.moderate',
    'custom-shop.operate',
    'catalog.operate',
    'order.view',
    'refund.propose',
    'refund.execute',
    'cares.publish',
    'system.administer',
    'permission.manage',
    'audit.view'
  )),

  CHECK (
    ("state" = 'ACTIVE' AND "version" = 0
      AND "revokedAt" IS NULL
      AND "revocationReference" IS NULL)
    OR
    ("state" = 'REVOKED' AND "version" = 1
      AND "revokedAt" IS NOT NULL
      AND "revokedAt" >= "issuedAt"
      AND "revocationReference" IS NOT NULL
      AND "revocationReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
  )
);

CREATE INDEX "TenantPermissionGrant_scope_state_idx"
ON "TenantPermissionGrant"
("tenantId", "memberId", "membershipId", "permission", "state");

CREATE UNIQUE INDEX "TenantPermissionGrant_one_active_scope"
ON "TenantPermissionGrant"
("tenantId", "memberId", "membershipId", "permission")
WHERE "state" = 'ACTIVE';

CREATE TABLE "TenantPermissionGrantEvent" (
  "tenantId" TEXT NOT NULL,
  "grantId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "evidenceReference" TEXT NOT NULL,
  "authorityReference" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "transactionMarker" TEXT NOT NULL DEFAULT pg_current_xact_id()::text,

  PRIMARY KEY ("tenantId", "grantId", "version"),
  UNIQUE ("tenantId", "operationId"),

  FOREIGN KEY ("tenantId", "grantId")
  REFERENCES "TenantPermissionGrant" ("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT,

  CHECK (
    ("version" = 0 AND "action" = 'ISSUE')
    OR ("version" = 1 AND "action" = 'REVOKE')
  ),

  CHECK ("operationId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  CHECK (length("subjectId") > 0 AND "subjectId" = btrim("subjectId")),
  CHECK ("evidenceReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  CHECK ("authorityReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$')
);

CREATE FUNCTION tenant_permission_grant_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Permission grant history cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."state" <> 'ACTIVE' OR NEW."version" <> 0 THEN
      RAISE EXCEPTION 'Permission grant must begin ACTIVE at version zero';
    END IF;

    PERFORM 1
    FROM "TenantMembership" m
    JOIN "User" u ON u."id" = m."memberId"
    JOIN "Tenant" t ON t."id" = m."tenantId"
    WHERE m."id" = NEW."membershipId"
      AND m."memberId" = NEW."memberId"
      AND m."tenantId" = NEW."tenantId"
      AND m."status" = 'ACTIVE'
      AND u."status" = 'ACTIVE'
      AND t."status" = 'ACTIVE'
      AND m."suspensionEffectiveAt" IS NULL
      AND m."suspensionReason" IS NULL
      AND u."suspensionEffectiveAt" IS NULL
      AND u."suspensionReason" IS NULL
      AND t."suspensionEffectiveAt" IS NULL
      AND t."suspensionReason" IS NULL
    FOR SHARE OF m, u, t;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active exact permission prerequisites required';
    END IF;

    RETURN NEW;
  END IF;

  IF ROW(
    NEW."tenantId", NEW."id", NEW."memberId",
    NEW."membershipId", NEW."permission",
    NEW."issuedAt", NEW."issuanceReference"
  ) IS DISTINCT FROM ROW(
    OLD."tenantId", OLD."id", OLD."memberId",
    OLD."membershipId", OLD."permission",
    OLD."issuedAt", OLD."issuanceReference"
  ) THEN
    RAISE EXCEPTION 'Permission grant identity is immutable';
  END IF;

  IF OLD."state" <> 'ACTIVE'
    OR OLD."version" <> 0
    OR NEW."state" <> 'REVOKED'
    OR NEW."version" <> 1 THEN
    RAISE EXCEPTION 'Invalid permission grant transition';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER tenant_permission_grant_guard
BEFORE INSERT OR UPDATE OR DELETE ON "TenantPermissionGrant"
FOR EACH ROW EXECUTE FUNCTION tenant_permission_grant_guard();

CREATE FUNCTION tenant_permission_event_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  g "TenantPermissionGrant"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Permission events are immutable';
  END IF;

  NEW."transactionMarker" := pg_current_xact_id()::text;

  SELECT * INTO g
  FROM "TenantPermissionGrant"
  WHERE "tenantId" = NEW."tenantId"
    AND "id" = NEW."grantId"
  FOR SHARE;

  IF NOT FOUND OR g."version" <> NEW."version" THEN
    RAISE EXCEPTION 'Permission event must match current grant version';
  END IF;

  IF NEW."version" = 0 THEN
    IF NEW."recordedAt" IS DISTINCT FROM g."issuedAt"
      OR NEW."evidenceReference" IS DISTINCT FROM g."issuanceReference" THEN
      RAISE EXCEPTION 'Issuance event mismatch';
    END IF;
  ELSE
    IF NEW."recordedAt" IS DISTINCT FROM g."revokedAt"
      OR NEW."evidenceReference" IS DISTINCT FROM g."revocationReference" THEN
      RAISE EXCEPTION 'Revocation event mismatch';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER tenant_permission_event_guard
BEFORE INSERT OR UPDATE OR DELETE ON "TenantPermissionGrantEvent"
FOR EACH ROW EXECUTE FUNCTION tenant_permission_event_guard();

CREATE FUNCTION tenant_permission_require_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "TenantPermissionGrantEvent" e
    WHERE e."tenantId" = NEW."tenantId"
      AND e."grantId" = NEW."id"
      AND e."version" = NEW."version"
      AND e."transactionMarker" = pg_current_xact_id()::text
      AND (
        (NEW."version" = 0 AND e."action" = 'ISSUE'
          AND e."recordedAt" = NEW."issuedAt"
          AND e."evidenceReference" = NEW."issuanceReference")
        OR
        (NEW."version" = 1 AND e."action" = 'REVOKE'
          AND e."recordedAt" = NEW."revokedAt"
          AND e."evidenceReference" = NEW."revocationReference")
      )
  ) THEN
    RAISE EXCEPTION 'Permission transition requires same-transaction audit evidence';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER tenant_permission_require_event
AFTER INSERT OR UPDATE ON "TenantPermissionGrant"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION tenant_permission_require_event();

CREATE FUNCTION tenant_permission_prevent_truncate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Permission authority history cannot be truncated';
END;
$$;

CREATE TRIGGER tenant_permission_grant_no_truncate
BEFORE TRUNCATE ON "TenantPermissionGrant"
FOR EACH STATEMENT EXECUTE FUNCTION tenant_permission_prevent_truncate();

CREATE TRIGGER tenant_permission_event_no_truncate
BEFORE TRUNCATE ON "TenantPermissionGrantEvent"
FOR EACH STATEMENT EXECUTE FUNCTION tenant_permission_prevent_truncate();

COMMIT;
