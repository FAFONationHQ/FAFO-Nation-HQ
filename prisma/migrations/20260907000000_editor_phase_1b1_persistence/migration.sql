-- Custom Editing Phase 1B-1: tenant-scoped canonical builds and immutable revisions.
BEGIN;

CREATE TABLE "EditorBuild" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "ownerKind" TEXT NOT NULL,
  "ownerRef" TEXT NOT NULL,
  "actingForCustomerRef" TEXT,
  "state" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "currentRevisionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EditorBuild_pkey" PRIMARY KEY ("tenantId", "id")
);

CREATE TABLE "EditorRevision" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "buildId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "parentRevisionId" TEXT,
  "createdBy" JSONB NOT NULL,
  "stateFingerprint" TEXT NOT NULL,
  "canonicalState" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EditorRevision_pkey" PRIMARY KEY ("tenantId", "id"),
  CONSTRAINT "EditorRevision_tenantId_buildId_fkey"
    FOREIGN KEY ("tenantId", "buildId")
    REFERENCES "EditorBuild"("tenantId", "id") ON DELETE RESTRICT
);

CREATE INDEX "EditorBuild_tenantId_ownerKind_ownerRef_updatedAt_idx"
  ON "EditorBuild"("tenantId", "ownerKind", "ownerRef", "updatedAt");
CREATE UNIQUE INDEX "EditorRevision_tenantId_buildId_sequence_key"
  ON "EditorRevision"("tenantId", "buildId", "sequence");
CREATE INDEX "EditorRevision_tenantId_buildId_createdAt_idx"
  ON "EditorRevision"("tenantId", "buildId", "createdAt");

CREATE FUNCTION "reject_editor_revision_update"() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Editor revisions are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "EditorRevision_reject_update"
  BEFORE UPDATE ON "EditorRevision"
  FOR EACH ROW EXECUTE FUNCTION "reject_editor_revision_update"();

COMMIT;
