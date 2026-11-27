BEGIN;
-- AlterTable
ALTER TABLE "EditorRevision" ADD COLUMN     "saveOperationId" TEXT,
ADD COLUMN     "saveRequestFingerprint" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "EditorRevision_tenantId_buildId_saveOperationId_key" ON "EditorRevision"("tenantId", "buildId", "saveOperationId");

COMMIT;
