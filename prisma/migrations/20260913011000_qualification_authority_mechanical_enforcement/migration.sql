-- F09 qualification authority mechanical database enforcement.
-- PARTIAL / NOT DEPLOYABLE: pointer, replacement, and aggregate/event completeness
-- enforcement remains outstanding. The final blocker rolls back this migration.

BEGIN;

CREATE TYPE "QualificationAuthorityOperationAction" AS ENUM (
  'ESTABLISH', 'INVALIDATE', 'REQUALIFY', 'SUPERSEDE', 'WITHDRAW'
);

CREATE TABLE "QualificationAuthorityOperation" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "requestFingerprint" TEXT NOT NULL,
  "action" "QualificationAuthorityOperationAction" NOT NULL,
  "applicabilityScopeId" TEXT NOT NULL,
  "expectedStartingAuthorityId" TEXT,
  "expectedStartingAuthorityVersion" INTEGER,
  "expectedFinalAuthorityId" TEXT NOT NULL,
  "expectedFinalAuthorityVersion" INTEGER NOT NULL,
  "requiredTransitionCount" INTEGER NOT NULL,
  "requiredEventCount" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QualificationAuthorityOperation_pkey" PRIMARY KEY ("tenantId", "id"),
  CONSTRAINT "QualificationAuthorityOperation_starting_authority_guard" CHECK (
    ("expectedStartingAuthorityId" IS NULL) = ("expectedStartingAuthorityVersion" IS NULL)
  ),
  CONSTRAINT "QualificationAuthorityOperation_version_guard" CHECK (
    "expectedFinalAuthorityVersion" >= 0
    AND ("expectedStartingAuthorityVersion" IS NULL OR "expectedStartingAuthorityVersion" >= 0)
  ),
  CONSTRAINT "QualificationAuthorityOperation_cardinality_guard" CHECK (
    ("action" IN ('ESTABLISH', 'INVALIDATE', 'WITHDRAW')
      AND "requiredTransitionCount" = 1 AND "requiredEventCount" = 1)
    OR ("action" IN ('REQUALIFY', 'SUPERSEDE')
      AND "requiredTransitionCount" = 2 AND "requiredEventCount" = 2)
  ),
  CONSTRAINT "QualificationAuthorityOperation_boundary_guard" CHECK (
    ("action" = 'ESTABLISH'
      AND "expectedStartingAuthorityId" IS NULL
      AND "expectedStartingAuthorityVersion" IS NULL
      AND "expectedFinalAuthorityVersion" = 0)
    OR ("action" IN ('INVALIDATE', 'WITHDRAW')
      AND "expectedStartingAuthorityId" IS NOT NULL
      AND "expectedFinalAuthorityVersion" = "expectedStartingAuthorityVersion" + 1)
    OR ("action" IN ('REQUALIFY', 'SUPERSEDE')
      AND "expectedStartingAuthorityId" IS NOT NULL
      AND "expectedFinalAuthorityVersion" = "expectedStartingAuthorityVersion" + 2)
  )
);

CREATE INDEX "QualificationAuthorityOperation_scope_created_idx"
ON "QualificationAuthorityOperation"("tenantId", "applicabilityScopeId", "createdAt");
CREATE INDEX "QualificationAuthorityOperation_starting_authority_idx"
ON "QualificationAuthorityOperation"("tenantId", "expectedStartingAuthorityId", "expectedStartingAuthorityVersion");
CREATE INDEX "QualificationAuthorityOperation_final_authority_idx"
ON "QualificationAuthorityOperation"("tenantId", "expectedFinalAuthorityId", "expectedFinalAuthorityVersion");

ALTER TABLE "QualificationAuthorityOperation"
  ADD CONSTRAINT "QualificationAuthorityOperation_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityOperation_scope_fkey"
  FOREIGN KEY ("tenantId", "applicabilityScopeId")
  REFERENCES "QualificationApplicabilityScope"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityOperation_starting_authority_fkey"
  FOREIGN KEY ("tenantId", "expectedStartingAuthorityId", "expectedStartingAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "QualificationAuthorityOperation_final_authority_fkey"
  FOREIGN KEY ("tenantId", "expectedFinalAuthorityId", "expectedFinalAuthorityVersion")
  REFERENCES "QualificationAuthority"("tenantId", "id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Existing authority events cannot be assigned to logical operations without
-- fabricating owner-approved operation facts. Reject instead of repairing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "QualificationAuthorityEvent") THEN
    RAISE EXCEPTION 'Existing qualification authority events require explicit operation records';
  END IF;
END;
$$;

DROP INDEX "QualificationAuthorityEvent_tenant_operation_key";
CREATE INDEX "QualificationAuthorityEvent_tenant_operation_idx"
ON "QualificationAuthorityEvent"("tenantId", "operationId");

ALTER TABLE "QualificationAuthorityEvent"
  ADD CONSTRAINT "QualificationAuthorityEvent_operation_fkey"
  FOREIGN KEY ("tenantId", "operationId")
  REFERENCES "QualificationAuthorityOperation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION "protect_qualification_applicability_identity"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Qualification applicability identity is immutable';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."authorityVersion" <> 0
      OR NEW."currentAuthorityId" IS NOT NULL
      OR NEW."currentAuthorityVersion" IS NOT NULL THEN
      RAISE EXCEPTION 'Qualification applicability must begin at version zero without a current pointer';
    END IF;
    RETURN NEW;
  END IF;

  IF ROW(
      NEW."tenantId", NEW."id", NEW."assetAuthorityBindingId",
      NEW."artworkMasterId", NEW."artworkMasterVersion", NEW."exactAssetId",
      NEW."productId", NEW."productVersion", NEW."productDefinitionVersion",
      NEW."variantId", NEW."variantVersion", NEW."variantDefinitionVersion",
      NEW."surfaceId", NEW."surfaceVersion", NEW."surfaceDefinitionVersion",
      NEW."nationalEditionId", NEW."nationalEditionVersion", NEW."nationalEditionDefinitionVersion",
      NEW."manufacturingAuthority", NEW."manufacturingCapabilityId",
      NEW."manufacturingCapabilityVersion", NEW."policyAuthority", NEW."policyId",
      NEW."policyVersion", NEW."qualificationVersion", NEW."createdAt"
    ) IS DISTINCT FROM ROW(
      OLD."tenantId", OLD."id", OLD."assetAuthorityBindingId",
      OLD."artworkMasterId", OLD."artworkMasterVersion", OLD."exactAssetId",
      OLD."productId", OLD."productVersion", OLD."productDefinitionVersion",
      OLD."variantId", OLD."variantVersion", OLD."variantDefinitionVersion",
      OLD."surfaceId", OLD."surfaceVersion", OLD."surfaceDefinitionVersion",
      OLD."nationalEditionId", OLD."nationalEditionVersion", OLD."nationalEditionDefinitionVersion",
      OLD."manufacturingAuthority", OLD."manufacturingCapabilityId",
      OLD."manufacturingCapabilityVersion", OLD."policyAuthority", OLD."policyId",
      OLD."policyVersion", OLD."qualificationVersion", OLD."createdAt"
    ) THEN
    RAISE EXCEPTION 'Qualification applicability identity is immutable';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "protect_qualification_authority_history"() RETURNS trigger AS $$
DECLARE
  prior_version INTEGER;
  prior_authority "QualificationAuthority"%ROWTYPE;
  replacement_authority "QualificationAuthority"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Qualification authority history is immutable';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF ROW(
        NEW."tenantId", NEW."id", NEW."version", NEW."applicabilityScopeId",
        NEW."qualificationId", NEW."qualificationPersistenceVersion", NEW."lifecycle",
        NEW."predecessorAuthorityId", NEW."predecessorAuthorityVersion",
        NEW."provenance", NEW."createdAt"
      ) IS DISTINCT FROM ROW(
        OLD."tenantId", OLD."id", OLD."version", OLD."applicabilityScopeId",
        OLD."qualificationId", OLD."qualificationPersistenceVersion", OLD."lifecycle",
        OLD."predecessorAuthorityId", OLD."predecessorAuthorityVersion",
        OLD."provenance", OLD."createdAt"
      ) THEN
      RAISE EXCEPTION 'Qualification authority identity and history are immutable';
    END IF;

    IF OLD."replacementAuthorityId" IS NOT NULL THEN
      IF NEW."replacementAuthorityId" IS DISTINCT FROM OLD."replacementAuthorityId"
        OR NEW."replacementAuthorityVersion" IS DISTINCT FROM OLD."replacementAuthorityVersion" THEN
        RAISE EXCEPTION 'Qualification authority replacement linkage is immutable';
      END IF;
    ELSIF NEW."replacementAuthorityId" IS NOT NULL THEN
      SELECT * INTO replacement_authority
      FROM "QualificationAuthority" authority
      WHERE authority."tenantId" = NEW."tenantId"
        AND authority."id" = NEW."replacementAuthorityId"
        AND authority."version" = NEW."replacementAuthorityVersion";

      IF replacement_authority."id" IS NULL
        OR NEW."lifecycle" NOT IN ('INVALIDATED', 'SUPERSEDED')
        OR replacement_authority."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId"
        OR replacement_authority."id" = NEW."id"
        OR replacement_authority."version" <> NEW."version" + 1
        OR replacement_authority."lifecycle" <> 'ACTIVE'
        OR replacement_authority."predecessorAuthorityId" IS DISTINCT FROM NEW."id"
        OR replacement_authority."predecessorAuthorityVersion" IS DISTINCT FROM NEW."version" THEN
        RAISE EXCEPTION 'Qualification authority replacement linkage is invalid';
      END IF;
    ELSIF NEW."replacementAuthorityVersion" IS NOT NULL THEN
      RAISE EXCEPTION 'Qualification authority replacement linkage is invalid';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."applicabilityScopeId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."qualificationId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."version" < 0
    OR NEW."qualificationPersistenceVersion" < 1 THEN
    RAISE EXCEPTION 'Qualification authority identity or version is invalid';
  END IF;

  IF NOT "gallery_authority_provenance_is_valid"(NEW."provenance") IS TRUE THEN
    RAISE EXCEPTION 'Qualification authority provenance is invalid';
  END IF;

  PERFORM 1
  FROM "QualificationApplicabilityScope" scope
  WHERE scope."tenantId" = NEW."tenantId"
    AND scope."id" = NEW."applicabilityScopeId"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Qualification authority applicability is missing';
  END IF;

  SELECT max(authority."version") INTO prior_version
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = NEW."tenantId"
    AND authority."applicabilityScopeId" = NEW."applicabilityScopeId";

  IF prior_version IS NULL THEN
    IF NEW."version" <> 0
      OR NEW."lifecycle" <> 'ACTIVE'
      OR NEW."predecessorAuthorityId" IS NOT NULL
      OR NEW."predecessorAuthorityVersion" IS NOT NULL THEN
      RAISE EXCEPTION 'Qualification authority must establish ACTIVE at version zero';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."version" <> prior_version + 1
    OR NEW."predecessorAuthorityId" IS NULL
    OR NEW."predecessorAuthorityVersion" IS DISTINCT FROM prior_version THEN
    RAISE EXCEPTION 'Qualification authority version sequence is invalid';
  END IF;

  SELECT * INTO prior_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = NEW."tenantId"
    AND authority."applicabilityScopeId" = NEW."applicabilityScopeId"
    AND authority."id" = NEW."predecessorAuthorityId"
    AND authority."version" = NEW."predecessorAuthorityVersion";

  IF prior_authority."id" IS NULL THEN
    RAISE EXCEPTION 'Qualification authority predecessor is missing or substituted';
  END IF;

  IF NEW."id" = prior_authority."id" THEN
    IF prior_authority."lifecycle" IN ('WITHDRAWN', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'Terminal qualification authority cannot transition';
    END IF;
    IF prior_authority."lifecycle" = 'ACTIVE'
      AND NEW."lifecycle" NOT IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'Active qualification authority transition is invalid';
    END IF;
    IF prior_authority."lifecycle" = 'INVALIDATED'
      AND NEW."lifecycle" NOT IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'Invalidated qualification authority cannot reactivate under the same identity';
    END IF;
  ELSE
    IF NEW."lifecycle" <> 'ACTIVE'
      OR prior_authority."lifecycle" NOT IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'Replacement qualification authority transition is invalid';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "protect_qualification_authority_event_history"() RETURNS trigger AS $$
DECLARE
  operation_row "QualificationAuthorityOperation"%ROWTYPE;
  previous_authority "QualificationAuthority"%ROWTYPE;
  resulting_authority "QualificationAuthority"%ROWTYPE;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Qualification authority event history is immutable';
  END IF;

  IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."applicabilityScopeId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."operationId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."requestFingerprint" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."resultingAuthorityVersion" < 0 THEN
    RAISE EXCEPTION 'Qualification authority event identity or version is invalid';
  END IF;

  IF NOT "gallery_authority_provenance_is_valid"(NEW."provenance") IS TRUE THEN
    RAISE EXCEPTION 'Qualification authority event provenance is invalid';
  END IF;

  SELECT * INTO operation_row
  FROM "QualificationAuthorityOperation" operation
  WHERE operation."tenantId" = NEW."tenantId"
    AND operation."id" = NEW."operationId";

  IF operation_row."id" IS NULL
    OR operation_row."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId"
    OR operation_row."requestFingerprint" IS DISTINCT FROM NEW."requestFingerprint"
    OR NEW."resultingAuthorityVersion" > operation_row."expectedFinalAuthorityVersion"
    OR NEW."resultingAuthorityVersion" <= COALESCE(
      operation_row."expectedStartingAuthorityVersion", -1
    ) THEN
    RAISE EXCEPTION 'Qualification authority event operation correspondence is invalid';
  END IF;

  SELECT * INTO resulting_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = NEW."tenantId"
    AND authority."id" = NEW."resultingAuthorityId"
    AND authority."version" = NEW."resultingAuthorityVersion";

  IF resulting_authority."id" IS NULL
    OR resulting_authority."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId"
    OR resulting_authority."lifecycle" IS DISTINCT FROM NEW."resultingLifecycle" THEN
    RAISE EXCEPTION 'Qualification authority event result is missing or contradictory';
  END IF;

  IF NEW."resultingAuthorityVersion" = 0 THEN
    IF NEW."previousAuthorityId" IS NOT NULL
      OR NEW."previousAuthorityVersion" IS NOT NULL
      OR NEW."previousLifecycle" IS NOT NULL
      OR NEW."resultingLifecycle" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Qualification authority establishment event is invalid';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO previous_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = NEW."tenantId"
    AND authority."id" = NEW."previousAuthorityId"
    AND authority."version" = NEW."previousAuthorityVersion";

  IF previous_authority."id" IS NULL
    OR previous_authority."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId"
    OR previous_authority."lifecycle" IS DISTINCT FROM NEW."previousLifecycle" THEN
    RAISE EXCEPTION 'Qualification authority event predecessor is missing or contradictory';
  END IF;

  IF previous_authority."lifecycle" IN ('WITHDRAWN', 'SUPERSEDED')
    AND previous_authority."id" = resulting_authority."id" THEN
    RAISE EXCEPTION 'Terminal qualification authority cannot transition';
  END IF;

  IF previous_authority."lifecycle" = 'INVALIDATED'
    AND resulting_authority."lifecycle" = 'ACTIVE'
    AND previous_authority."id" = resulting_authority."id" THEN
    RAISE EXCEPTION 'Invalidated qualification authority requires a new identity';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "protect_qualification_authority_operation"() RETURNS trigger AS $$
DECLARE
  scope_row "QualificationApplicabilityScope"%ROWTYPE;
  starting_authority "QualificationAuthority"%ROWTYPE;
  final_authority "QualificationAuthority"%ROWTYPE;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Qualification authority operation is immutable';
  END IF;

  IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."requestFingerprint" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."applicabilityScopeId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
    OR NEW."expectedFinalAuthorityId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z' THEN
    RAISE EXCEPTION 'Qualification authority operation identity is invalid';
  END IF;

  SELECT * INTO scope_row
  FROM "QualificationApplicabilityScope" scope
  WHERE scope."tenantId" = NEW."tenantId"
    AND scope."id" = NEW."applicabilityScopeId";

  SELECT * INTO final_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = NEW."tenantId"
    AND authority."id" = NEW."expectedFinalAuthorityId"
    AND authority."version" = NEW."expectedFinalAuthorityVersion";

  IF scope_row."id" IS NULL
    OR final_authority."id" IS NULL
    OR final_authority."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId" THEN
    RAISE EXCEPTION 'Qualification authority operation scope or final authority is invalid';
  END IF;

  IF NEW."expectedStartingAuthorityId" IS NOT NULL THEN
    SELECT * INTO starting_authority
    FROM "QualificationAuthority" authority
    WHERE authority."tenantId" = NEW."tenantId"
      AND authority."id" = NEW."expectedStartingAuthorityId"
      AND authority."version" = NEW."expectedStartingAuthorityVersion";

    IF starting_authority."id" IS NULL
      OR starting_authority."applicabilityScopeId" IS DISTINCT FROM NEW."applicabilityScopeId" THEN
      RAISE EXCEPTION 'Qualification authority operation starting authority is invalid';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "enforce_qualification_authority_operation_completeness"()
RETURNS trigger AS $$
DECLARE
  operation_row "QualificationAuthorityOperation"%ROWTYPE;
  starting_authority "QualificationAuthority"%ROWTYPE;
  intermediate_authority "QualificationAuthority"%ROWTYPE;
  final_authority "QualificationAuthority"%ROWTYPE;
  expected_intermediate_lifecycle "QualificationAuthorityLifecycle";
  expected_final_lifecycle "QualificationAuthorityLifecycle";
  observed_event_count INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'QualificationAuthorityOperation' THEN
    SELECT * INTO operation_row
    FROM "QualificationAuthorityOperation" operation
    WHERE operation."tenantId" = NEW."tenantId"
      AND operation."id" = NEW."id";
  ELSE
    SELECT * INTO operation_row
    FROM "QualificationAuthorityOperation" operation
    WHERE operation."tenantId" = NEW."tenantId"
      AND operation."id" = NEW."operationId";
  END IF;

  IF operation_row."id" IS NULL THEN
    RAISE EXCEPTION 'Qualification authority event requires its logical operation';
  END IF;

  SELECT * INTO final_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = operation_row."tenantId"
    AND authority."id" = operation_row."expectedFinalAuthorityId"
    AND authority."version" = operation_row."expectedFinalAuthorityVersion";

  IF operation_row."expectedStartingAuthorityId" IS NOT NULL THEN
    SELECT * INTO starting_authority
    FROM "QualificationAuthority" authority
    WHERE authority."tenantId" = operation_row."tenantId"
      AND authority."id" = operation_row."expectedStartingAuthorityId"
      AND authority."version" = operation_row."expectedStartingAuthorityVersion";
  END IF;

  SELECT count(*) INTO observed_event_count
  FROM "QualificationAuthorityEvent" event
  WHERE event."tenantId" = operation_row."tenantId"
    AND event."operationId" = operation_row."id";

  IF observed_event_count <> operation_row."requiredEventCount"
    OR operation_row."requiredTransitionCount" <> operation_row."requiredEventCount"
    OR EXISTS (
      SELECT 1
      FROM "QualificationAuthorityEvent" event
      WHERE event."tenantId" = operation_row."tenantId"
        AND event."operationId" = operation_row."id"
        AND (
          event."applicabilityScopeId" IS DISTINCT FROM operation_row."applicabilityScopeId"
          OR event."requestFingerprint" IS DISTINCT FROM operation_row."requestFingerprint"
          OR event."resultingAuthorityVersion" <= COALESCE(
            operation_row."expectedStartingAuthorityVersion", -1
          )
          OR event."resultingAuthorityVersion" > operation_row."expectedFinalAuthorityVersion"
          OR NOT "gallery_authority_provenance_is_valid"(event."provenance") IS TRUE
        )
    ) THEN
    RAISE EXCEPTION 'Qualification authority operation event membership is incomplete or contradictory';
  END IF;

  IF operation_row."action" = 'ESTABLISH' THEN
    IF operation_row."expectedStartingAuthorityId" IS NOT NULL
      OR operation_row."expectedStartingAuthorityVersion" IS NOT NULL
      OR operation_row."expectedFinalAuthorityVersion" <> 0
      OR operation_row."requiredTransitionCount" <> 1
      OR final_authority."id" IS NULL
      OR final_authority."lifecycle" <> 'ACTIVE'
      OR final_authority."predecessorAuthorityId" IS NOT NULL
      OR final_authority."predecessorAuthorityVersion" IS NOT NULL
      OR final_authority."replacementAuthorityId" IS NOT NULL
      OR final_authority."replacementAuthorityVersion" IS NOT NULL
      OR (
        SELECT count(*)
        FROM "QualificationAuthorityEvent" event
        WHERE event."tenantId" = operation_row."tenantId"
          AND event."operationId" = operation_row."id"
          AND event."previousAuthorityId" IS NULL
          AND event."previousAuthorityVersion" IS NULL
          AND event."previousLifecycle" IS NULL
          AND event."resultingAuthorityId" = final_authority."id"
          AND event."resultingAuthorityVersion" = final_authority."version"
          AND event."resultingLifecycle" = 'ACTIVE'
      ) <> 1 THEN
      RAISE EXCEPTION 'Qualification authority establishment operation is incomplete';
    END IF;
    RETURN NULL;
  END IF;

  IF starting_authority."id" IS NULL
    OR final_authority."id" IS NULL
    OR starting_authority."applicabilityScopeId" IS DISTINCT FROM operation_row."applicabilityScopeId"
    OR final_authority."applicabilityScopeId" IS DISTINCT FROM operation_row."applicabilityScopeId" THEN
    RAISE EXCEPTION 'Qualification authority operation boundary is missing or substituted';
  END IF;

  IF operation_row."action" IN ('INVALIDATE', 'WITHDRAW') THEN
    expected_final_lifecycle := CASE operation_row."action"
      WHEN 'INVALIDATE' THEN 'INVALIDATED'::"QualificationAuthorityLifecycle"
      ELSE 'WITHDRAWN'::"QualificationAuthorityLifecycle"
    END;
    IF operation_row."requiredTransitionCount" <> 1
      OR (operation_row."action" = 'INVALIDATE' AND starting_authority."lifecycle" <> 'ACTIVE')
      OR (operation_row."action" = 'WITHDRAW'
        AND starting_authority."lifecycle" NOT IN ('ACTIVE', 'INVALIDATED'))
      OR final_authority."id" IS DISTINCT FROM starting_authority."id"
      OR final_authority."version" <> starting_authority."version" + 1
      OR final_authority."lifecycle" IS DISTINCT FROM expected_final_lifecycle
      OR final_authority."predecessorAuthorityId" IS DISTINCT FROM starting_authority."id"
      OR final_authority."predecessorAuthorityVersion" IS DISTINCT FROM starting_authority."version"
      OR final_authority."replacementAuthorityId" IS NOT NULL
      OR final_authority."replacementAuthorityVersion" IS NOT NULL
      OR (
        SELECT count(*)
        FROM "QualificationAuthorityEvent" event
        WHERE event."tenantId" = operation_row."tenantId"
          AND event."operationId" = operation_row."id"
          AND event."previousAuthorityId" = starting_authority."id"
          AND event."previousAuthorityVersion" = starting_authority."version"
          AND event."previousLifecycle" = starting_authority."lifecycle"
          AND event."resultingAuthorityId" = final_authority."id"
          AND event."resultingAuthorityVersion" = final_authority."version"
          AND event."resultingLifecycle" = expected_final_lifecycle
      ) <> 1 THEN
      RAISE EXCEPTION 'Qualification authority single-transition operation is incomplete';
    END IF;
    RETURN NULL;
  END IF;

  expected_intermediate_lifecycle := CASE operation_row."action"
    WHEN 'REQUALIFY' THEN 'INVALIDATED'::"QualificationAuthorityLifecycle"
    ELSE 'SUPERSEDED'::"QualificationAuthorityLifecycle"
  END;

  SELECT * INTO intermediate_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = operation_row."tenantId"
    AND authority."applicabilityScopeId" = operation_row."applicabilityScopeId"
    AND authority."version" = starting_authority."version" + 1;

  IF operation_row."action" NOT IN ('REQUALIFY', 'SUPERSEDE')
    OR operation_row."requiredTransitionCount" <> 2
    OR (operation_row."action" = 'REQUALIFY' AND starting_authority."lifecycle" <> 'INVALIDATED')
    OR (operation_row."action" = 'SUPERSEDE'
      AND starting_authority."lifecycle" NOT IN ('ACTIVE', 'INVALIDATED'))
    OR intermediate_authority."id" IS NULL
    OR intermediate_authority."id" IS DISTINCT FROM starting_authority."id"
    OR intermediate_authority."lifecycle" IS DISTINCT FROM expected_intermediate_lifecycle
    OR intermediate_authority."predecessorAuthorityId" IS DISTINCT FROM starting_authority."id"
    OR intermediate_authority."predecessorAuthorityVersion" IS DISTINCT FROM starting_authority."version"
    OR intermediate_authority."replacementAuthorityId" IS DISTINCT FROM final_authority."id"
    OR intermediate_authority."replacementAuthorityVersion" IS DISTINCT FROM final_authority."version"
    OR final_authority."id" = starting_authority."id"
    OR final_authority."version" <> intermediate_authority."version" + 1
    OR final_authority."lifecycle" <> 'ACTIVE'
    OR final_authority."predecessorAuthorityId" IS DISTINCT FROM intermediate_authority."id"
    OR final_authority."predecessorAuthorityVersion" IS DISTINCT FROM intermediate_authority."version"
    OR final_authority."replacementAuthorityId" IS NOT NULL
    OR final_authority."replacementAuthorityVersion" IS NOT NULL
    OR (
      SELECT count(*)
      FROM "QualificationAuthorityEvent" event
      WHERE event."tenantId" = operation_row."tenantId"
        AND event."operationId" = operation_row."id"
        AND event."previousAuthorityId" = starting_authority."id"
        AND event."previousAuthorityVersion" = starting_authority."version"
        AND event."previousLifecycle" = starting_authority."lifecycle"
        AND event."resultingAuthorityId" = intermediate_authority."id"
        AND event."resultingAuthorityVersion" = intermediate_authority."version"
        AND event."resultingLifecycle" = expected_intermediate_lifecycle
    ) <> 1
    OR (
      SELECT count(*)
      FROM "QualificationAuthorityEvent" event
      WHERE event."tenantId" = operation_row."tenantId"
        AND event."operationId" = operation_row."id"
        AND event."previousAuthorityId" = intermediate_authority."id"
        AND event."previousAuthorityVersion" = intermediate_authority."version"
        AND event."previousLifecycle" = intermediate_authority."lifecycle"
        AND event."resultingAuthorityId" = final_authority."id"
        AND event."resultingAuthorityVersion" = final_authority."version"
        AND event."resultingLifecycle" = 'ACTIVE'
    ) <> 1 THEN
    RAISE EXCEPTION 'Qualification authority replacement operation is incomplete';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION "enforce_qualification_authority_scope_integrity"()
RETURNS trigger AS $$
DECLARE
  scope_row "QualificationApplicabilityScope"%ROWTYPE;
  current_authority "QualificationAuthority"%ROWTYPE;
  authority_count INTEGER;
  distinct_version_count INTEGER;
  minimum_version INTEGER;
  maximum_version INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'QualificationApplicabilityScope' THEN
    SELECT * INTO scope_row
    FROM "QualificationApplicabilityScope" scope
    WHERE scope."tenantId" = NEW."tenantId"
      AND scope."id" = NEW."id";
  ELSE
    SELECT * INTO scope_row
    FROM "QualificationApplicabilityScope" scope
    WHERE scope."tenantId" = NEW."tenantId"
      AND scope."id" = NEW."applicabilityScopeId";
  END IF;

  IF scope_row."id" IS NULL
    OR scope_row."currentAuthorityId" IS NULL
    OR scope_row."currentAuthorityVersion" IS NULL THEN
    RAISE EXCEPTION 'Qualification authority scope requires a current authority pointer';
  END IF;

  SELECT count(*), count(DISTINCT authority."version"),
    min(authority."version"), max(authority."version")
  INTO authority_count, distinct_version_count, minimum_version, maximum_version
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = scope_row."tenantId"
    AND authority."applicabilityScopeId" = scope_row."id";

  SELECT * INTO current_authority
  FROM "QualificationAuthority" authority
  WHERE authority."tenantId" = scope_row."tenantId"
    AND authority."id" = scope_row."currentAuthorityId"
    AND authority."version" = scope_row."currentAuthorityVersion";

  IF authority_count = 0
    OR minimum_version <> 0
    OR maximum_version IS DISTINCT FROM scope_row."authorityVersion"
    OR scope_row."currentAuthorityVersion" IS DISTINCT FROM scope_row."authorityVersion"
    OR authority_count <> maximum_version + 1
    OR distinct_version_count <> authority_count
    OR current_authority."id" IS NULL
    OR current_authority."applicabilityScopeId" IS DISTINCT FROM scope_row."id"
    OR current_authority."lifecycle" NOT IN ('ACTIVE', 'INVALIDATED', 'WITHDRAWN') THEN
    RAISE EXCEPTION 'Qualification authority scope pointer or version history is contradictory';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "QualificationAuthority" authority
    WHERE authority."tenantId" = scope_row."tenantId"
      AND authority."applicabilityScopeId" = scope_row."id"
      AND (
        SELECT count(*)
        FROM "QualificationAuthorityOperation" operation
        WHERE operation."tenantId" = authority."tenantId"
          AND operation."applicabilityScopeId" = authority."applicabilityScopeId"
          AND (
            (
              operation."expectedFinalAuthorityId" = authority."id"
              AND operation."expectedFinalAuthorityVersion" = authority."version"
            )
            OR (
              operation."action" IN ('REQUALIFY', 'SUPERSEDE')
              AND operation."expectedStartingAuthorityId" = authority."id"
              AND operation."expectedStartingAuthorityVersion" = authority."version" - 1
              AND operation."expectedFinalAuthorityVersion" = authority."version" + 1
            )
          )
      ) <> 1
  ) THEN
    RAISE EXCEPTION 'Qualification authority history contains an orphan or multiply-owned version';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "QualificationAuthority" intermediate
    LEFT JOIN "QualificationAuthority" successor
      ON successor."tenantId" = intermediate."tenantId"
     AND successor."id" = intermediate."replacementAuthorityId"
     AND successor."version" = intermediate."replacementAuthorityVersion"
    WHERE intermediate."tenantId" = scope_row."tenantId"
      AND intermediate."applicabilityScopeId" = scope_row."id"
      AND intermediate."replacementAuthorityId" IS NOT NULL
      AND (
        intermediate."lifecycle" NOT IN ('INVALIDATED', 'SUPERSEDED')
        OR successor."id" IS NULL
        OR successor."applicabilityScopeId" IS DISTINCT FROM intermediate."applicabilityScopeId"
        OR successor."id" = intermediate."id"
        OR successor."version" <> intermediate."version" + 1
        OR successor."lifecycle" <> 'ACTIVE'
        OR successor."predecessorAuthorityId" IS DISTINCT FROM intermediate."id"
        OR successor."predecessorAuthorityVersion" IS DISTINCT FROM intermediate."version"
        OR (
          SELECT count(*)
          FROM "QualificationAuthorityOperation" operation
          WHERE operation."tenantId" = intermediate."tenantId"
            AND operation."applicabilityScopeId" = intermediate."applicabilityScopeId"
            AND operation."action" = CASE intermediate."lifecycle"
              WHEN 'INVALIDATED' THEN 'REQUALIFY'::"QualificationAuthorityOperationAction"
              ELSE 'SUPERSEDE'::"QualificationAuthorityOperationAction"
            END
            AND operation."expectedStartingAuthorityId" = intermediate."id"
            AND operation."expectedStartingAuthorityVersion" = intermediate."version" - 1
            AND operation."expectedFinalAuthorityId" = successor."id"
            AND operation."expectedFinalAuthorityVersion" = successor."version"
        ) <> 1
      )
  ) THEN
    RAISE EXCEPTION 'Qualification authority replacement linkage is contradictory';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "QualificationAuthority" successor
    LEFT JOIN "QualificationAuthority" intermediate
      ON intermediate."tenantId" = successor."tenantId"
     AND intermediate."id" = successor."predecessorAuthorityId"
     AND intermediate."version" = successor."predecessorAuthorityVersion"
    WHERE successor."tenantId" = scope_row."tenantId"
      AND successor."applicabilityScopeId" = scope_row."id"
      AND successor."predecessorAuthorityId" IS NOT NULL
      AND successor."predecessorAuthorityId" IS DISTINCT FROM successor."id"
      AND (
        intermediate."id" IS NULL
        OR intermediate."applicabilityScopeId" IS DISTINCT FROM successor."applicabilityScopeId"
        OR intermediate."replacementAuthorityId" IS DISTINCT FROM successor."id"
        OR intermediate."replacementAuthorityVersion" IS DISTINCT FROM successor."version"
      )
  ) THEN
    RAISE EXCEPTION 'Qualification authority successor lacks reciprocal replacement linkage';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "QualificationApplicabilityScope_identity_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QualificationApplicabilityScope"
FOR EACH ROW EXECUTE FUNCTION "protect_qualification_applicability_identity"();

CREATE TRIGGER "QualificationAuthority_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QualificationAuthority"
FOR EACH ROW EXECUTE FUNCTION "protect_qualification_authority_history"();

CREATE TRIGGER "QualificationAuthorityEvent_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QualificationAuthorityEvent"
FOR EACH ROW EXECUTE FUNCTION "protect_qualification_authority_event_history"();

CREATE TRIGGER "QualificationAuthorityOperation_history_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "QualificationAuthorityOperation"
FOR EACH ROW EXECUTE FUNCTION "protect_qualification_authority_operation"();

CREATE CONSTRAINT TRIGGER "QualificationAuthorityOperation_completeness_guard"
AFTER INSERT ON "QualificationAuthorityOperation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_qualification_authority_operation_completeness"();

CREATE CONSTRAINT TRIGGER "QualificationAuthorityEvent_operation_completeness_guard"
AFTER INSERT ON "QualificationAuthorityEvent"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_qualification_authority_operation_completeness"();

CREATE CONSTRAINT TRIGGER "QualificationApplicabilityScope_pointer_integrity_guard"
AFTER INSERT OR UPDATE ON "QualificationApplicabilityScope"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_qualification_authority_scope_integrity"();

CREATE CONSTRAINT TRIGGER "QualificationAuthority_scope_integrity_guard"
AFTER INSERT OR UPDATE ON "QualificationAuthority"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "enforce_qualification_authority_scope_integrity"();

-- Historical reconciliation is rejection-only. It neither repairs nor fabricates
-- authority, event, applicability, lifecycle, or provenance records.
DO $$
BEGIN
  IF EXISTS (
    WITH sequenced_authorities AS (
      SELECT authority.*,
        row_number() OVER (
          PARTITION BY authority."tenantId", authority."applicabilityScopeId"
          ORDER BY authority."version", authority."id"
        ) AS authority_ordinal,
        lag(authority."id") OVER (
          PARTITION BY authority."tenantId", authority."applicabilityScopeId"
          ORDER BY authority."version", authority."id"
        ) AS prior_id,
        lag(authority."version") OVER (
          PARTITION BY authority."tenantId", authority."applicabilityScopeId"
          ORDER BY authority."version", authority."id"
        ) AS prior_version,
        lag(authority."lifecycle") OVER (
          PARTITION BY authority."tenantId", authority."applicabilityScopeId"
          ORDER BY authority."version", authority."id"
        ) AS prior_lifecycle
      FROM "QualificationAuthority" authority
    ), authority_ranges AS (
      SELECT authority."tenantId", authority."applicabilityScopeId",
        count(*) AS authority_count,
        count(DISTINCT authority."version") AS distinct_version_count,
        min(authority."version") AS minimum_version,
        max(authority."version") AS maximum_version
      FROM "QualificationAuthority" authority
      GROUP BY authority."tenantId", authority."applicabilityScopeId"
    ), initial_events AS (
      SELECT event.*
      FROM "QualificationAuthorityEvent" event
      WHERE event."resultingAuthorityVersion" = 0
    ), terminal_events AS (
      SELECT DISTINCT ON (event."tenantId", event."applicabilityScopeId") event.*
      FROM "QualificationAuthorityEvent" event
      ORDER BY event."tenantId", event."applicabilityScopeId",
        event."resultingAuthorityVersion" DESC, event."id" DESC
    ), audited_events AS (
      SELECT event.*,
        scope."id" AS matched_scope_id,
        previous_authority."id" AS matched_previous_id,
        previous_authority."applicabilityScopeId" AS previous_scope_id,
        previous_authority."lifecycle" AS persisted_previous_lifecycle,
        resulting_authority."id" AS matched_resulting_id,
        resulting_authority."applicabilityScopeId" AS resulting_scope_id,
        resulting_authority."lifecycle" AS persisted_resulting_lifecycle
      FROM "QualificationAuthorityEvent" event
      LEFT JOIN "QualificationApplicabilityScope" scope
        ON scope."tenantId" = event."tenantId"
       AND scope."id" = event."applicabilityScopeId"
      LEFT JOIN "QualificationAuthority" previous_authority
        ON previous_authority."tenantId" = event."tenantId"
       AND previous_authority."id" = event."previousAuthorityId"
       AND previous_authority."version" = event."previousAuthorityVersion"
      LEFT JOIN "QualificationAuthority" resulting_authority
        ON resulting_authority."tenantId" = event."tenantId"
       AND resulting_authority."id" = event."resultingAuthorityId"
       AND resulting_authority."version" = event."resultingAuthorityVersion"
    )
    SELECT 1
    FROM "QualificationApplicabilityScope" scope
    LEFT JOIN authority_ranges ranges
      ON ranges."tenantId" = scope."tenantId"
     AND ranges."applicabilityScopeId" = scope."id"
    LEFT JOIN initial_events initial_event
      ON initial_event."tenantId" = scope."tenantId"
     AND initial_event."applicabilityScopeId" = scope."id"
    LEFT JOIN terminal_events terminal_event
      ON terminal_event."tenantId" = scope."tenantId"
     AND terminal_event."applicabilityScopeId" = scope."id"
    WHERE ranges.authority_count IS NULL
      OR ranges.minimum_version IS DISTINCT FROM 0
      OR ranges.authority_count IS DISTINCT FROM ranges.maximum_version + 1
      OR ranges.distinct_version_count IS DISTINCT FROM ranges.authority_count
      OR scope."authorityVersion" IS DISTINCT FROM ranges.maximum_version
      OR initial_event."id" IS NULL
      OR initial_event."previousAuthorityId" IS NOT NULL
      OR initial_event."previousAuthorityVersion" IS NOT NULL
      OR initial_event."previousLifecycle" IS NOT NULL
      OR initial_event."resultingLifecycle" IS DISTINCT FROM 'ACTIVE'
      OR terminal_event."id" IS NULL
      OR terminal_event."resultingAuthorityVersion" IS DISTINCT FROM ranges.maximum_version
    UNION ALL
    SELECT 1
    FROM sequenced_authorities authority
    LEFT JOIN "QualificationApplicabilityScope" scope
      ON scope."tenantId" = authority."tenantId"
     AND scope."id" = authority."applicabilityScopeId"
    WHERE scope."id" IS NULL
      OR NOT "gallery_authority_provenance_is_valid"(authority."provenance") IS TRUE
      OR CASE
        WHEN authority.authority_ordinal = 1 THEN NOT (
          authority."version" = 0
          AND authority."lifecycle" = 'ACTIVE'
          AND authority."predecessorAuthorityId" IS NULL
          AND authority."predecessorAuthorityVersion" IS NULL
          AND authority.prior_id IS NULL
          AND authority.prior_version IS NULL
          AND authority.prior_lifecycle IS NULL
        )
        ELSE NOT (
          authority.prior_version IS NOT NULL
          AND authority."version" = authority.prior_version + 1
          AND authority."version" = authority.authority_ordinal - 1
          AND authority."predecessorAuthorityId" IS NOT DISTINCT FROM authority.prior_id
          AND authority."predecessorAuthorityVersion" IS NOT DISTINCT FROM authority.prior_version
          AND (
            (
              authority."id" = authority.prior_id
              AND authority.prior_lifecycle = 'ACTIVE'
              AND authority."lifecycle" IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED')
            )
            OR (
              authority."id" = authority.prior_id
              AND authority.prior_lifecycle = 'INVALIDATED'
              AND authority."lifecycle" IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED')
            )
            OR (
              authority."id" <> authority.prior_id
              AND authority.prior_lifecycle IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED')
              AND authority."lifecycle" = 'ACTIVE'
            )
          )
        )
      END
    UNION ALL
    SELECT 1
    FROM audited_events event
    WHERE event.matched_scope_id IS NULL
      OR event.matched_resulting_id IS NULL
      OR event.resulting_scope_id IS DISTINCT FROM event."applicabilityScopeId"
      OR event.persisted_resulting_lifecycle IS DISTINCT FROM event."resultingLifecycle"
      OR NOT "gallery_authority_provenance_is_valid"(event."provenance") IS TRUE
      OR CASE
        WHEN event."resultingAuthorityVersion" = 0 THEN NOT (
          event."previousAuthorityId" IS NULL
          AND event."previousAuthorityVersion" IS NULL
          AND event."previousLifecycle" IS NULL
          AND event."resultingLifecycle" = 'ACTIVE'
        )
        ELSE NOT (
          event.matched_previous_id IS NOT NULL
          AND event.previous_scope_id IS NOT DISTINCT FROM event."applicabilityScopeId"
          AND event.persisted_previous_lifecycle IS NOT DISTINCT FROM event."previousLifecycle"
          AND event."previousAuthorityVersion" < event."resultingAuthorityVersion"
          AND (
            (
              event."previousAuthorityId" = event."resultingAuthorityId"
              AND event."previousLifecycle" = 'ACTIVE'
              AND event."resultingLifecycle" IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED')
            )
            OR (
              event."previousAuthorityId" = event."resultingAuthorityId"
              AND event."previousLifecycle" = 'INVALIDATED'
              AND event."resultingLifecycle" IN ('INVALIDATED', 'WITHDRAWN', 'SUPERSEDED')
            )
            OR (
              event."previousAuthorityId" <> event."resultingAuthorityId"
              AND event."resultingLifecycle" = 'ACTIVE'
            )
          )
        )
      END
  ) THEN
    RAISE EXCEPTION 'Existing qualification authority history violates the F09 integrity contract';
  END IF;
END;
$$;

-- Reconcile historical aggregate facts that are enforced transactionally above
-- but are not established by the row-local history audit.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "QualificationApplicabilityScope" scope
    LEFT JOIN "QualificationAuthority" current_authority
      ON current_authority."tenantId" = scope."tenantId"
     AND current_authority."id" = scope."currentAuthorityId"
     AND current_authority."version" = scope."currentAuthorityVersion"
    WHERE scope."currentAuthorityId" IS NULL
      OR scope."currentAuthorityVersion" IS DISTINCT FROM scope."authorityVersion"
      OR current_authority."id" IS NULL
      OR current_authority."applicabilityScopeId" IS DISTINCT FROM scope."id"
      OR current_authority."lifecycle" NOT IN ('ACTIVE', 'INVALIDATED', 'WITHDRAWN')
    UNION ALL
    SELECT 1
    FROM "QualificationAuthority" authority
    WHERE (
        SELECT count(*)
        FROM "QualificationAuthorityOperation" operation
        WHERE operation."tenantId" = authority."tenantId"
          AND operation."applicabilityScopeId" = authority."applicabilityScopeId"
          AND (
            (
              operation."expectedFinalAuthorityId" = authority."id"
              AND operation."expectedFinalAuthorityVersion" = authority."version"
            )
            OR (
              operation."action" IN ('REQUALIFY', 'SUPERSEDE')
              AND operation."expectedStartingAuthorityId" = authority."id"
              AND operation."expectedStartingAuthorityVersion" = authority."version" - 1
              AND operation."expectedFinalAuthorityVersion" = authority."version" + 1
            )
          )
      ) <> 1
    UNION ALL
    SELECT 1
    FROM "QualificationAuthority" intermediate
    LEFT JOIN "QualificationAuthority" successor
      ON successor."tenantId" = intermediate."tenantId"
     AND successor."id" = intermediate."replacementAuthorityId"
     AND successor."version" = intermediate."replacementAuthorityVersion"
    WHERE intermediate."replacementAuthorityId" IS NOT NULL
      AND (
        intermediate."lifecycle" NOT IN ('INVALIDATED', 'SUPERSEDED')
        OR successor."id" IS NULL
        OR successor."applicabilityScopeId" IS DISTINCT FROM intermediate."applicabilityScopeId"
        OR successor."id" = intermediate."id"
        OR successor."version" <> intermediate."version" + 1
        OR successor."lifecycle" <> 'ACTIVE'
        OR successor."predecessorAuthorityId" IS DISTINCT FROM intermediate."id"
        OR successor."predecessorAuthorityVersion" IS DISTINCT FROM intermediate."version"
      )
    UNION ALL
    SELECT 1
    FROM "QualificationAuthority" successor
    LEFT JOIN "QualificationAuthority" intermediate
      ON intermediate."tenantId" = successor."tenantId"
     AND intermediate."id" = successor."predecessorAuthorityId"
     AND intermediate."version" = successor."predecessorAuthorityVersion"
    WHERE successor."predecessorAuthorityId" IS NOT NULL
      AND successor."predecessorAuthorityId" IS DISTINCT FROM successor."id"
      AND (
        intermediate."id" IS NULL
        OR intermediate."applicabilityScopeId" IS DISTINCT FROM successor."applicabilityScopeId"
        OR intermediate."replacementAuthorityId" IS DISTINCT FROM successor."id"
        OR intermediate."replacementAuthorityVersion" IS DISTINCT FROM successor."version"
      )
    UNION ALL
    SELECT 1
    FROM "QualificationAuthorityEvent" event
    WHERE (
        event."resultingAuthorityVersion" = 0
        AND (
          event."previousAuthorityId" IS NOT NULL
          OR event."previousAuthorityVersion" IS NOT NULL
          OR event."previousLifecycle" IS NOT NULL
        )
      )
      OR (
        event."resultingAuthorityVersion" > 0
        AND event."previousAuthorityVersion" IS DISTINCT FROM event."resultingAuthorityVersion" - 1
      )
    UNION ALL
    SELECT 1
    FROM "QualificationAuthorityOperation" operation
    LEFT JOIN "QualificationApplicabilityScope" scope
      ON scope."tenantId" = operation."tenantId"
     AND scope."id" = operation."applicabilityScopeId"
    LEFT JOIN "QualificationAuthority" starting_authority
      ON starting_authority."tenantId" = operation."tenantId"
     AND starting_authority."id" = operation."expectedStartingAuthorityId"
     AND starting_authority."version" = operation."expectedStartingAuthorityVersion"
    LEFT JOIN "QualificationAuthority" final_authority
      ON final_authority."tenantId" = operation."tenantId"
     AND final_authority."id" = operation."expectedFinalAuthorityId"
     AND final_authority."version" = operation."expectedFinalAuthorityVersion"
    WHERE operation."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
      OR operation."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
      OR operation."requestFingerprint" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
      OR operation."applicabilityScopeId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
      OR operation."expectedFinalAuthorityId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
      OR scope."id" IS NULL
      OR final_authority."id" IS NULL
      OR final_authority."applicabilityScopeId" IS DISTINCT FROM operation."applicabilityScopeId"
      OR (
        operation."expectedStartingAuthorityId" IS NOT NULL
        AND (
          starting_authority."id" IS NULL
          OR starting_authority."applicabilityScopeId" IS DISTINCT FROM operation."applicabilityScopeId"
        )
      )
      OR (
        SELECT count(*)
        FROM "QualificationAuthorityEvent" event
        WHERE event."tenantId" = operation."tenantId"
          AND event."operationId" = operation."id"
      ) <> operation."requiredEventCount"
      OR EXISTS (
        SELECT 1
        FROM "QualificationAuthorityEvent" event
        WHERE event."tenantId" = operation."tenantId"
          AND event."operationId" = operation."id"
          AND (
            event."applicabilityScopeId" IS DISTINCT FROM operation."applicabilityScopeId"
            OR event."requestFingerprint" IS DISTINCT FROM operation."requestFingerprint"
            OR event."resultingAuthorityVersion" <= COALESCE(
              operation."expectedStartingAuthorityVersion", -1
            )
            OR event."resultingAuthorityVersion" > operation."expectedFinalAuthorityVersion"
          )
      )
      OR CASE operation."action"
        WHEN 'ESTABLISH' THEN NOT (
          operation."expectedStartingAuthorityId" IS NULL
          AND operation."expectedStartingAuthorityVersion" IS NULL
          AND operation."expectedFinalAuthorityVersion" = 0
          AND final_authority."lifecycle" = 'ACTIVE'
          AND final_authority."predecessorAuthorityId" IS NULL
          AND final_authority."replacementAuthorityId" IS NULL
          AND (
            SELECT count(*)
            FROM "QualificationAuthorityEvent" event
            WHERE event."tenantId" = operation."tenantId"
              AND event."operationId" = operation."id"
              AND event."previousAuthorityId" IS NULL
              AND event."previousAuthorityVersion" IS NULL
              AND event."previousLifecycle" IS NULL
              AND event."resultingAuthorityId" = final_authority."id"
              AND event."resultingAuthorityVersion" = final_authority."version"
              AND event."resultingLifecycle" = 'ACTIVE'
          ) = 1
        )
        WHEN 'INVALIDATE' THEN NOT (
          starting_authority."lifecycle" = 'ACTIVE'
          AND final_authority."id" = starting_authority."id"
          AND final_authority."version" = starting_authority."version" + 1
          AND final_authority."lifecycle" = 'INVALIDATED'
        )
        WHEN 'WITHDRAW' THEN NOT (
          starting_authority."lifecycle" IN ('ACTIVE', 'INVALIDATED')
          AND final_authority."id" = starting_authority."id"
          AND final_authority."version" = starting_authority."version" + 1
          AND final_authority."lifecycle" = 'WITHDRAWN'
        )
        WHEN 'REQUALIFY' THEN NOT (
          starting_authority."lifecycle" = 'INVALIDATED'
          AND final_authority."id" IS DISTINCT FROM starting_authority."id"
          AND final_authority."version" = starting_authority."version" + 2
          AND final_authority."lifecycle" = 'ACTIVE'
          AND (
            SELECT count(*)
            FROM "QualificationAuthority" intermediate
            WHERE intermediate."tenantId" = operation."tenantId"
              AND intermediate."applicabilityScopeId" = operation."applicabilityScopeId"
              AND intermediate."id" = starting_authority."id"
              AND intermediate."version" = starting_authority."version" + 1
              AND intermediate."lifecycle" = 'INVALIDATED'
              AND intermediate."replacementAuthorityId" = final_authority."id"
              AND intermediate."replacementAuthorityVersion" = final_authority."version"
          ) = 1
        )
        WHEN 'SUPERSEDE' THEN NOT (
          starting_authority."lifecycle" IN ('ACTIVE', 'INVALIDATED')
          AND final_authority."id" IS DISTINCT FROM starting_authority."id"
          AND final_authority."version" = starting_authority."version" + 2
          AND final_authority."lifecycle" = 'ACTIVE'
          AND (
            SELECT count(*)
            FROM "QualificationAuthority" intermediate
            WHERE intermediate."tenantId" = operation."tenantId"
              AND intermediate."applicabilityScopeId" = operation."applicabilityScopeId"
              AND intermediate."id" = starting_authority."id"
              AND intermediate."version" = starting_authority."version" + 1
              AND intermediate."lifecycle" = 'SUPERSEDED'
              AND intermediate."replacementAuthorityId" = final_authority."id"
              AND intermediate."replacementAuthorityVersion" = final_authority."version"
          ) = 1
        )
      END
  ) THEN
    RAISE EXCEPTION 'Existing qualification authority aggregate history violates the F09 integrity contract';
  END IF;
END;
$$;

COMMIT;
