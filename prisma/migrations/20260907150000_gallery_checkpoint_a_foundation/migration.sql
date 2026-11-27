-- CreateTable
CREATE TABLE "GalleryDesign" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryDesign_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "GalleryProductionMaster" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "designId" TEXT NOT NULL,
    "nationalEditionId" TEXT,
    "currentVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryProductionMaster_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "GalleryMasterVersion" (
    "tenantId" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "versionRef" TEXT NOT NULL,
    "lifecycle" TEXT NOT NULL,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryMasterVersion_pkey" PRIMARY KEY ("tenantId","masterId","version")
);

-- CreateTable
CREATE TABLE "GalleryDerivative" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "masterVersion" INTEGER NOT NULL,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryDerivative_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "GalleryAsset" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "masterVersion" INTEGER NOT NULL,
    "derivativeId" TEXT,
    "role" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" BIGINT NOT NULL,
    "storageReference" TEXT NOT NULL,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryAsset_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "GalleryRightsAssessment" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "masterVersion" INTEGER NOT NULL,
    "assetId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "assessment" JSONB NOT NULL,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryRightsAssessment_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "GalleryQualification" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "masterVersion" INTEGER NOT NULL,
    "assetId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "coverageKey" TEXT NOT NULL,
    "qualification" JSONB NOT NULL,
    "provenance" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GalleryQualification_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateIndex
CREATE INDEX "GalleryProductionMaster_tenantId_designId_nationalEditionId_idx" ON "GalleryProductionMaster"("tenantId", "designId", "nationalEditionId");

-- CreateIndex
CREATE UNIQUE INDEX "GalleryMasterVersion_tenantId_masterId_versionRef_key" ON "GalleryMasterVersion"("tenantId", "masterId", "versionRef");

-- CreateIndex
CREATE INDEX "GalleryDerivative_tenantId_masterId_masterVersion_idx" ON "GalleryDerivative"("tenantId", "masterId", "masterVersion");

-- CreateIndex
CREATE INDEX "GalleryAsset_tenantId_checksum_idx" ON "GalleryAsset"("tenantId", "checksum");

-- CreateIndex
CREATE INDEX "GalleryAsset_tenantId_masterId_masterVersion_idx" ON "GalleryAsset"("tenantId", "masterId", "masterVersion");

-- CreateIndex
CREATE INDEX "GalleryAsset_tenantId_derivativeId_idx" ON "GalleryAsset"("tenantId", "derivativeId");

-- CreateIndex
CREATE INDEX "GalleryRightsAssessment_tenantId_assetId_purpose_createdAt_idx" ON "GalleryRightsAssessment"("tenantId", "assetId", "purpose", "createdAt");

-- CreateIndex
CREATE INDEX "GalleryRightsAssessment_tenantId_masterId_masterVersion_idx" ON "GalleryRightsAssessment"("tenantId", "masterId", "masterVersion");

-- CreateIndex
CREATE INDEX "GalleryQualification_tenantId_assetId_coverageKey_createdAt_idx" ON "GalleryQualification"("tenantId", "assetId", "coverageKey", "createdAt");

-- CreateIndex
CREATE INDEX "GalleryQualification_tenantId_masterId_masterVersion_idx" ON "GalleryQualification"("tenantId", "masterId", "masterVersion");

-- AddForeignKey
ALTER TABLE "GalleryProductionMaster" ADD CONSTRAINT "GalleryProductionMaster_tenantId_designId_fkey" FOREIGN KEY ("tenantId", "designId") REFERENCES "GalleryDesign"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryMasterVersion" ADD CONSTRAINT "GalleryMasterVersion_tenantId_masterId_fkey" FOREIGN KEY ("tenantId", "masterId") REFERENCES "GalleryProductionMaster"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryDerivative" ADD CONSTRAINT "GalleryDerivative_tenantId_masterId_masterVersion_fkey" FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryAsset" ADD CONSTRAINT "GalleryAsset_tenantId_masterId_masterVersion_fkey" FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryRightsAssessment" ADD CONSTRAINT "GalleryRightsAssessment_tenantId_masterId_masterVersion_fkey" FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryRightsAssessment" ADD CONSTRAINT "GalleryRightsAssessment_tenantId_assetId_fkey" FOREIGN KEY ("tenantId", "assetId") REFERENCES "GalleryAsset"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryQualification" ADD CONSTRAINT "GalleryQualification_tenantId_masterId_masterVersion_fkey" FOREIGN KEY ("tenantId", "masterId", "masterVersion") REFERENCES "GalleryMasterVersion"("tenantId", "masterId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GalleryQualification" ADD CONSTRAINT "GalleryQualification_tenantId_assetId_fkey" FOREIGN KEY ("tenantId", "assetId") REFERENCES "GalleryAsset"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
