import assert from "node:assert/strict";
import { test } from "vitest";

import { PrismaGalleryBinaryValidationRepository } from "../../lib/gallery/binary-validation.ts";
import { PrismaGalleryTransformationDerivativeRepository } from "../../lib/gallery/transformation-derivative.ts";
import { PrismaGalleryTransformationExecutionRepository } from "../../lib/gallery/transformation-execution.ts";

const access = {
  tenantId: "tenant-a",
  authorization: { subjectId: "operator-a", permissions: ["custom-shop.operate"] },
};
const evidence = Object.freeze({
  evidenceReference: "evidence-a",
  authorityReference: "authority-a",
  recordedAt: "2026-09-13T12:00:00.000Z",
});
const malformedEvidence = Object.freeze({ ...evidence, recordedAt: "2026-09-13T12:00:00" });

const binaryClient = (verificationEvidence) => ({
  galleryIngestionAttempt: {
    async findUnique() {
      return {
        storageOperationId: "storage-a",
        storageReference: "storage-reference-a",
        checksum: "sha256:" + "a".repeat(64),
        mimeType: "image/png",
        byteSize: 10n,
      };
    },
  },
  galleryStorageOperation: {
    async findUnique() {
      return {
        id: "storage-a",
        state: "VERIFIED",
        adapterKey: "adapter-a",
        storageReference: "storage-reference-a",
        observedChecksum: "sha256:" + "a".repeat(64),
        observedMimeType: "image/png",
        observedByteSize: 10n,
        verificationEvidence,
        verifiedAt: new Date("2026-09-13T12:00:00.000Z"),
      };
    },
  },
});

test("binary authoritative input requires valid historical storage verification evidence", async () => {
  const valid = await new PrismaGalleryBinaryValidationRepository(binaryClient(evidence))
    .getAuthoritativeInput(access, "ingestion-a");
  assert.equal(valid.ok, true);
  const invalid = await new PrismaGalleryBinaryValidationRepository(binaryClient(malformedEvidence))
    .getAuthoritativeInput(access, "ingestion-a");
  assert.deepEqual(invalid, { ok: false, code: "NOT_FOUND" });
});

const transformationClient = ({ acquisition = evidence, verification = evidence } = {}) => ({
  galleryTransformationOperation: {
    async findUnique() {
      return {
        id: "transformation-a",
        state: "REGISTERED",
        version: 0,
        validationId: "validation-a",
        recipeVersion: "gallery-transformation-recipe/v1",
        recipeFingerprint: "a".repeat(64),
        canonicalRecipe: { recipeVersion: "gallery-transformation-recipe/v1", kind: "CAPABILITY_PIPELINE", steps: [] },
      };
    },
  },
  galleryBinaryValidation: {
    async findUnique() {
      return {
        state: "VALID",
        ingestionAttemptId: "ingestion-a",
        observedChecksum: "sha256:" + "a".repeat(64),
        observedByteCount: 10n,
        detectedFormat: "PNG",
        structuralFacts: { width: 1, height: 1 },
        resultEvidence: { acquisition },
        completedAt: new Date("2026-09-13T12:00:00.000Z"),
      };
    },
  },
  galleryIngestionAttempt: {
    async findUnique() {
      return { storageOperationId: "storage-a", storageReference: "storage-reference-a", mimeType: "image/png" };
    },
  },
  galleryStorageOperation: {
    async findUnique() {
      return {
        state: "VERIFIED",
        adapterKey: "adapter-a",
        storageReference: "storage-reference-a",
        observedChecksum: "sha256:" + "a".repeat(64),
        observedMimeType: "image/png",
        observedByteSize: 10n,
        verificationEvidence: verification,
        verifiedAt: new Date("2026-09-13T12:00:00.000Z"),
      };
    },
  },
});

test("transformation progression validates historical binary result and storage evidence", async () => {
  assert.ok(await new PrismaGalleryTransformationExecutionRepository(transformationClient())
    .sourceContext(access, "transformation-a"));
  assert.equal(await new PrismaGalleryTransformationExecutionRepository(
    transformationClient({ acquisition: malformedEvidence }),
  ).sourceContext(access, "transformation-a"), undefined);
  assert.equal(await new PrismaGalleryTransformationExecutionRepository(
    transformationClient({ verification: malformedEvidence }),
  ).sourceContext(access, "transformation-a"), undefined);
});

const derivativeRequest = Object.freeze({
  registrationId: "registration-a",
  operationId: "operation-a",
  transformationId: "transformation-a",
  executionId: "execution-a",
  expectedExecutionVersion: 1,
  sourceAssetId: "source-asset-a",
  expectedSourceMasterVersion: 1,
  outputStorageOperationId: "output-storage-a",
  outputIngestionAttemptId: "output-ingestion-a",
  outputIngestionOperationId: "output-ingestion-operation-a",
  outputValidationId: "output-validation-a",
  outputValidationOperationId: "output-validation-operation-a",
  expectedOutputValidationVersion: 1,
  validatorVersion: "validator-a",
  derivativeId: "derivative-a",
  assetId: "output-asset-a",
  provenance: evidence,
  createdAt: evidence.recordedAt,
});

const derivativeClient = ({
  executionProvenance = evidence,
  sourceAcquisition = evidence,
  storageVerification = evidence,
  outputAcquisition = evidence,
} = {}) => {
  const checksum = "sha256:" + "b".repeat(64);
  const sourceValidation = {
    state: "VALID",
    version: 1,
    validatorVersion: "validator-a",
    ingestionAttemptId: "source-ingestion-a",
    observedChecksum: checksum,
    observedByteCount: 10n,
    detectedFormat: "PNG",
    structuralFacts: { width: 1, height: 1 },
    resultEvidence: { acquisition: sourceAcquisition },
  };
  const outputValidation = {
    ...sourceValidation,
    ingestionAttemptId: "output-ingestion-a",
    resultEvidence: { acquisition: outputAcquisition },
  };
  const sourceIngestion = {
    state: "COMPLETED",
    resultingAssetId: "source-asset-a",
    assetId: "source-asset-a",
    masterId: "master-a",
    masterVersion: 1,
    masterVersionRef: "master-a-v1",
    checksum,
    mimeType: "image/png",
    byteSize: 10n,
    storageReference: "source-storage-reference-a",
  };
  const outputIngestion = {
    storageOperationId: "output-storage-a",
    designId: "design-a",
    nationalEditionId: "edition-a",
    masterId: "master-a",
    masterVersion: 1,
    masterVersionRef: "master-a-v1",
    derivativeId: "derivative-a",
    assetId: "output-asset-a",
    role: "METHOD_DERIVATIVE",
    checksum,
    mimeType: "image/png",
    byteSize: 10n,
    storageReference: "output-storage-reference-a",
  };
  const client = {
    galleryTransformationExecution: {
      async findUnique() {
        return { id: "execution-a", transformationId: "transformation-a", state: "ENGINE_SUCCEEDED", version: 1,
          outputChecksum: checksum, outputByteCount: 10n, outputMimeType: "image/png", resultEvidence: {}, provenance: executionProvenance };
      },
    },
    galleryTransformationOperation: {
      async findUnique() { return { state: "REGISTERED", version: 0, validationId: "source-validation-a" }; },
    },
    galleryBinaryValidation: {
      async findUnique(query) {
        return query.where.tenantId_id.id === "output-validation-a" ? outputValidation : sourceValidation;
      },
    },
    galleryIngestionAttempt: {
      async findUnique(query) {
        return query.where.tenantId_id.id === "output-ingestion-a" ? outputIngestion : sourceIngestion;
      },
    },
    galleryAsset: {
      async findUnique() {
        return { id: "source-asset-a", masterId: "master-a", masterVersion: 1, checksum, mimeType: "image/png",
          byteSize: 10n, storageReference: "source-storage-reference-a" };
      },
    },
    galleryProductionMaster: { async findUnique() { return { designId: "design-a", nationalEditionId: "edition-a" }; } },
    galleryMasterVersion: { async findUnique() { return { versionRef: "master-a-v1" }; } },
    galleryStorageOperation: {
      async findUnique() {
        return { id: "output-storage-a", transformationExecutionId: "execution-a", state: "VERIFIED",
          storageReference: "output-storage-reference-a", storageReceipt: "receipt-a", verificationEvidence: storageVerification,
          verifiedAt: new Date("2026-09-13T12:00:00.000Z"), observedChecksum: checksum, observedByteSize: 10n,
          observedMimeType: "image/png", adapterKey: "adapter-a" };
      },
    },
    async $transaction(callback) { return await callback(client); },
  };
  return client;
};

test("derivative input gate contains incompatible execution, source, and storage evidence", async () => {
  assert.ok(await new PrismaGalleryTransformationDerivativeRepository(derivativeClient())
    .inputGate(access, derivativeRequest));
  for (const override of [
    { executionProvenance: malformedEvidence },
    { sourceAcquisition: malformedEvidence },
    { storageVerification: malformedEvidence },
  ]) {
    await assert.rejects(
      new PrismaGalleryTransformationDerivativeRepository(derivativeClient(override))
        .inputGate(access, derivativeRequest),
    );
  }
});

test("derivative registration rejects incompatible output validation evidence before writes", async () => {
  const result = await new PrismaGalleryTransformationDerivativeRepository(derivativeClient({
    outputAcquisition: malformedEvidence,
  })).register(access, derivativeRequest);
  assert.deepEqual(result, { ok: false, code: "OUTPUT_VALIDATION_REJECTED" });
});
