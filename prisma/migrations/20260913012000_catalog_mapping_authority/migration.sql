BEGIN;
-- CreateTable
CREATE TABLE "CatalogMappingAuthority" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMappingAuthority_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "CatalogMappingAuthorityEvent" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "mappingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "previousState" TEXT,
    "resultingState" TEXT NOT NULL,
    "previousVersion" INTEGER,
    "resultingVersion" INTEGER NOT NULL,
    "mappingPayload" JSONB,
    "approvalEvidence" JSONB,
    "dependencyProvenance" JSONB,
    "replacementId" TEXT,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMappingAuthorityEvent_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateIndex
CREATE INDEX "CatalogMappingAuthority_tenantId_kind_scopeKey_state_idx" ON "CatalogMappingAuthority"("tenantId", "kind", "scopeKey", "state");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMappingAuthority_tenantId_id_kind_key" ON "CatalogMappingAuthority"("tenantId", "id", "kind");

-- CreateIndex
CREATE INDEX "CatalogMappingAuthorityEvent_tenantId_mappingId_createdAt_idx" ON "CatalogMappingAuthorityEvent"("tenantId", "mappingId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMappingAuthorityEvent_tenantId_operationId_key" ON "CatalogMappingAuthorityEvent"("tenantId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMappingAuthorityEvent_tenantId_mappingId_resultingVe_key" ON "CatalogMappingAuthorityEvent"("tenantId", "mappingId", "resultingVersion");

-- AddForeignKey
ALTER TABLE "CatalogMappingAuthorityEvent" ADD CONSTRAINT "CatalogMappingAuthorityEvent_tenantId_mappingId_kind_fkey" FOREIGN KEY ("tenantId", "mappingId", "kind") REFERENCES "CatalogMappingAuthority"("tenantId", "id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "CatalogMappingAuthority"
ADD CONSTRAINT "CatalogMappingAuthority_tenant_fkey"
FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "CatalogMappingAuthority"
ADD CONSTRAINT "CatalogMappingAuthority_kind_check"
CHECK ("kind" IN ('EDITOR_PRODUCT_BINDING', 'STATIC_PRESENTATION'));

ALTER TABLE "CatalogMappingAuthority"
ADD CONSTRAINT "CatalogMappingAuthority_state_check"
CHECK ("state" IN ('ACTIVE', 'INVALIDATED', 'SUPERSEDED', 'WITHDRAWN'));

ALTER TABLE "CatalogMappingAuthority"
ADD CONSTRAINT "CatalogMappingAuthority_version_check"
CHECK ("version" >= 0);

CREATE UNIQUE INDEX "CatalogMappingAuthority_active_scope_key"
ON "CatalogMappingAuthority" ("tenantId", "kind", "scopeKey")
WHERE "state" = 'ACTIVE';

ALTER TABLE "CatalogMappingAuthorityEvent"
ADD CONSTRAINT "CatalogMappingAuthorityEvent_replacement_fkey"
FOREIGN KEY ("tenantId", "replacementId", "kind")
REFERENCES "CatalogMappingAuthority" ("tenantId", "id", "kind")
ON DELETE RESTRICT ON UPDATE RESTRICT
DEFERRABLE INITIALLY DEFERRED;

CREATE UNIQUE INDEX "CatalogMappingAuthorityEvent_replacement_key"
ON "CatalogMappingAuthorityEvent" ("tenantId", "replacementId", "kind")
WHERE "replacementId" IS NOT NULL;

CREATE FUNCTION "catalog_mapping_transition_valid"(
    prior_state TEXT,
    next_state TEXT,
    operation TEXT
) RETURNS BOOLEAN
LANGUAGE SQL IMMUTABLE AS $$
SELECT CASE
    WHEN prior_state IS NULL THEN
        operation = 'ESTABLISH' AND next_state = 'ACTIVE'
    WHEN prior_state = 'ACTIVE' THEN
        (operation = 'INVALIDATE' AND next_state = 'INVALIDATED')
        OR (operation = 'SUPERSEDE' AND next_state = 'SUPERSEDED')
        OR (operation = 'WITHDRAW' AND next_state = 'WITHDRAWN')
    WHEN prior_state = 'INVALIDATED' THEN
        (operation = 'REACTIVATE' AND next_state = 'ACTIVE')
        OR (operation = 'SUPERSEDE' AND next_state = 'SUPERSEDED')
        OR (operation = 'WITHDRAW' AND next_state = 'WITHDRAWN')
    ELSE FALSE
END;
$$;

CREATE FUNCTION "protect_catalog_mapping_authority"()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Mapping authority cannot be deleted';
    END IF;

    IF NEW."tenantId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
       OR NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
       OR length(btrim(NEW."scopeKey")) = 0
       OR jsonb_typeof(NEW."scope") IS DISTINCT FROM 'object'
       OR NEW."updatedAt" < NEW."createdAt" THEN
        RAISE EXCEPTION 'Invalid mapping authority identity or scope';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW."state" <> 'ACTIVE' OR NEW."version" <> 0
           OR NEW."createdAt" IS DISTINCT FROM NEW."updatedAt" THEN
            RAISE EXCEPTION 'Invalid initial mapping authority';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
       OR NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."kind" IS DISTINCT FROM OLD."kind"
       OR NEW."scopeKey" IS DISTINCT FROM OLD."scopeKey"
       OR NEW."scope" IS DISTINCT FROM OLD."scope"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR NEW."version" <> OLD."version" + 1
       OR NEW."updatedAt" < OLD."updatedAt"
       OR OLD."state" IN ('SUPERSEDED', 'WITHDRAWN') THEN
        RAISE EXCEPTION 'Invalid mapping authority mutation';
    END IF;

    IF NOT (
        (OLD."state" = 'ACTIVE'
            AND NEW."state" IN ('INVALIDATED', 'SUPERSEDED', 'WITHDRAWN'))
        OR
        (OLD."state" = 'INVALIDATED'
            AND NEW."state" IN ('ACTIVE', 'SUPERSEDED', 'WITHDRAWN'))
    ) THEN
        RAISE EXCEPTION 'Invalid mapping lifecycle transition';
    END IF;

    RETURN NEW;
END;
$$;

ALTER TABLE "CatalogMappingAuthorityEvent"
ADD COLUMN "transactionMarker" TEXT NOT NULL
DEFAULT pg_current_xact_id()::text;

CREATE UNIQUE INDEX "CatalogMappingEvent_replacement_owner_key"
ON "CatalogMappingAuthorityEvent" ("tenantId", "replacementId")
WHERE "replacementId" IS NOT NULL;

CREATE FUNCTION "protect_catalog_mapping_event"()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    aggregate_row "CatalogMappingAuthority"%ROWTYPE;
    prior_event "CatalogMappingAuthorityEvent"%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Mapping authority history is immutable';
    END IF;

    IF NEW."id" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
       OR NEW."operationId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
       OR NEW."subjectId" COLLATE "C" !~ '\A[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z'
       OR NEW."requestFingerprint" !~ '^[a-f0-9]{64}$'
       OR "gallery_authority_provenance_is_valid"(NEW."provenance") IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid mapping event identity or provenance';
    END IF;

    NEW."transactionMarker" := pg_current_xact_id()::text;

    SELECT * INTO aggregate_row
    FROM "CatalogMappingAuthority"
    WHERE "tenantId" = NEW."tenantId"
      AND "id" = NEW."mappingId"
      AND "kind" = NEW."kind";

    IF NOT FOUND
       OR aggregate_row."state" IS DISTINCT FROM NEW."resultingState"
       OR aggregate_row."version" IS DISTINCT FROM NEW."resultingVersion"
       OR aggregate_row."updatedAt" IS DISTINCT FROM NEW."createdAt" THEN
        RAISE EXCEPTION 'Mapping event does not match aggregate';
    END IF;

    IF "catalog_mapping_transition_valid"(
        NEW."previousState",
        NEW."resultingState",
        NEW."action"
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid mapping event transition';
    END IF;

    IF NEW."resultingVersion" = 0 THEN
        IF NEW."previousVersion" IS NOT NULL
           OR NEW."previousState" IS NOT NULL
           OR NEW."action" <> 'ESTABLISH' THEN
            RAISE EXCEPTION 'Invalid establishment event';
        END IF;
    ELSE
        SELECT * INTO prior_event
        FROM "CatalogMappingAuthorityEvent"
        WHERE "tenantId" = NEW."tenantId"
          AND "mappingId" = NEW."mappingId"
          AND "resultingVersion" = NEW."resultingVersion" - 1;

        IF NOT FOUND
           OR NEW."previousVersion" IS DISTINCT FROM prior_event."resultingVersion"
           OR NEW."previousState" IS DISTINCT FROM prior_event."resultingState"
           OR NEW."createdAt" < prior_event."createdAt" THEN
            RAISE EXCEPTION 'Invalid mapping event history sequence';
        END IF;
    END IF;

    IF NEW."action" IN ('ESTABLISH', 'REACTIVATE', 'SUPERSEDE') THEN
        IF jsonb_typeof(NEW."approvalEvidence") IS DISTINCT FROM 'object'
           OR NEW."approvalEvidence" = '{}'::jsonb
           OR jsonb_typeof(NEW."mappingPayload") IS DISTINCT FROM 'object'
           OR NEW."mappingPayload" = '{}'::jsonb
           OR jsonb_typeof(NEW."dependencyProvenance") IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Mapping approval payload required';
        END IF;

        IF jsonb_array_length(NEW."dependencyProvenance") = 0 THEN
            RAISE EXCEPTION 'Mapping dependency provenance required';
        END IF;
    END IF;

    IF NEW."action" = 'SUPERSEDE' THEN
        IF NEW."replacementId" IS NULL
           OR NEW."replacementId" = NEW."mappingId" THEN
            RAISE EXCEPTION 'Distinct replacement mapping required';
        END IF;
    ELSIF NEW."replacementId" IS NOT NULL THEN
        RAISE EXCEPTION 'Unexpected replacement mapping';
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION "enforce_catalog_mapping_event_completeness"()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    event_row "CatalogMappingAuthorityEvent"%ROWTYPE;
BEGIN
    SELECT * INTO event_row
    FROM "CatalogMappingAuthorityEvent"
    WHERE "tenantId" = NEW."tenantId"
      AND "mappingId" = NEW."id"
      AND "kind" = NEW."kind"
      AND "resultingVersion" = NEW."version";

    IF NOT FOUND
       OR event_row."resultingState" IS DISTINCT FROM NEW."state"
       OR event_row."createdAt" IS DISTINCT FROM NEW."updatedAt" THEN
        RAISE EXCEPTION 'Mapping transition requires immutable event';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF event_row."action" <> 'ESTABLISH' THEN
            RAISE EXCEPTION 'Establishment event required';
        END IF;
    ELSE
        IF event_row."previousVersion" IS DISTINCT FROM OLD."version"
           OR event_row."previousState" IS DISTINCT FROM OLD."state" THEN
            RAISE EXCEPTION 'Mapping transition history mismatch';
        END IF;
    END IF;

    IF event_row."action" = 'SUPERSEDE' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM "CatalogMappingAuthority" replacement
            JOIN "CatalogMappingAuthorityEvent" establishment
              ON establishment."tenantId" = replacement."tenantId"
             AND establishment."mappingId" = replacement."id"
             AND establishment."kind" = replacement."kind"
             AND establishment."resultingVersion" = 0
            WHERE replacement."tenantId" = NEW."tenantId"
              AND replacement."id" = event_row."replacementId"
              AND replacement."kind" = NEW."kind"
              AND replacement."scopeKey" = NEW."scopeKey"
              AND replacement."scope" = NEW."scope"
              AND replacement."state" = 'ACTIVE'
              AND replacement."version" = 0
              AND establishment."action" = 'ESTABLISH'
              AND establishment."createdAt" = event_row."createdAt"
              AND establishment."transactionMarker" = event_row."transactionMarker"
              AND establishment."approvalEvidence" = event_row."approvalEvidence"
              AND establishment."mappingPayload" = event_row."mappingPayload"
              AND establishment."dependencyProvenance" = event_row."dependencyProvenance"
        ) THEN
            RAISE EXCEPTION 'Replacement mapping integrity failure';
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

CREATE TRIGGER "CatalogMappingAuthority_guard"
BEFORE INSERT OR UPDATE OR DELETE
ON "CatalogMappingAuthority"
FOR EACH ROW
EXECUTE FUNCTION "protect_catalog_mapping_authority"();

CREATE TRIGGER "CatalogMappingAuthorityEvent_history_guard"
BEFORE INSERT OR UPDATE OR DELETE
ON "CatalogMappingAuthorityEvent"
FOR EACH ROW
EXECUTE FUNCTION "protect_catalog_mapping_event"();

CREATE CONSTRAINT TRIGGER "CatalogMappingAuthority_completeness_guard"
AFTER INSERT OR UPDATE
ON "CatalogMappingAuthority"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_catalog_mapping_event_completeness"();

COMMIT;
