import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  DeterministicGalleryBinaryAcquisitionPort,
  GalleryBinaryValidationService,
  PrismaGalleryBinaryValidationRepository,
} from "../../lib/gallery/binary-validation.ts";
import {
  DeterministicGalleryDurableStorageAdapter,
  GalleryTransformationOutputStorageService,
} from "../../lib/gallery/durable-storage.ts";
import { PrismaGalleryIngestionRepository } from "../../lib/gallery/ingestion.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";
import {
  GalleryTransformationDerivativeService,
  PrismaGalleryTransformationDerivativeRepository,
} from "../../lib/gallery/transformation-derivative.ts";
import {
  GalleryTransformationExecutionService,
  PrismaGalleryTransformationExecutionRepository,
  SharpGalleryTransformationEngine,
} from "../../lib/gallery/transformation-execution.ts";
import { PrismaGalleryTransformationRepository } from "../../lib/gallery/transformation.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const storage = new PrismaGalleryStorageRepository(prisma);
const bridge = new PrismaGalleryStorageIngestionBridge(prisma);
const ingestion = new PrismaGalleryIngestionRepository(prisma);
const validations = new PrismaGalleryBinaryValidationRepository(prisma);
const transformations = new PrismaGalleryTransformationRepository(prisma);
const executions = new PrismaGalleryTransformationExecutionRepository(prisma);
const registrations = new PrismaGalleryTransformationDerivativeRepository(prisma);
const validationService = new GalleryBinaryValidationService(validations, () => time(24));
const registrationService = new GalleryTransformationDerivativeService(
  registrations, bridge, validationService, () => time(24),
);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-derivative-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const adapterKey = "opaque-durable-storage-v1";
const access = (tenantId = tenantA, permissions = ["custom-shop.operate"]) => ({
  tenantId,
  authorization: { subjectId: operator, permissions },
});
const time = (minute) => "2026-09-08T04:" + String(minute).padStart(2, "0") + ":00.000Z";
const evidence = (name, minute = 0) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(minute),
});
const sha256 = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();
const crc32 = (value) => {
  let crc = 0xffffffff;
  for (const byte of value) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};
const pngChunk = (name, data) => {
  const type = Buffer.from(name, "ascii");
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  type.copy(result, 4);
  Buffer.from(data).copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([type, Buffer.from(data)])), 8 + data.length);
  return result;
};
const png = () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 128]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

async function fixture(name, tenantId = tenantA, options = {}) {
  const sourceBytes = png();
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const sourceDerivativeId = id(name + "-source-derivative");
  const sourceAssetId = id(name + "-source-asset");
  const masterVersionRef = id(name + "-master-v1");
  const nationalEditionId = id(name + "-edition");
  assert.equal((await gallery.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId, currentVersion: 0, createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef: masterVersionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-master-v1", 2), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId: sourceDerivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-source-derivative", 3), createdAt: time(3),
  })).ok, true);

  const sourceStorageId = id(name + "-source-storage");
  const sourceReference = id(name + "-source-reference");
  const sourceChecksum = sha256(sourceBytes);
  assert.equal((await storage.register(access(tenantId), {
    storageOperationId: sourceStorageId,
    operationId: id(name + "-source-storage-operation"),
    adapterKey: "opaque-source-storage-v1",
    expected: { checksum: sourceChecksum, mimeType: "image/png", byteSize: BigInt(sourceBytes.length) },
    declaredFilename: name + ".png",
    provenance: evidence(name + "-source-storage", 4), createdAt: time(4),
  })).ok, true);
  assert.equal((await storage.verify(access(tenantId), sourceStorageId, 0, {
    storageReference: sourceReference,
    storageReceipt: id(name + "-source-receipt"),
    checksum: sourceChecksum,
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    verifiedAt: time(5),
    evidence: evidence(name + "-source-verified", 5),
  })).ok, true);

  const sourceIngestionId = id(name + "-source-ingestion");
  assert.equal((await bridge.bridge(access(tenantId), {
    storageOperationId: sourceStorageId,
    ingestion: {
      attemptId: sourceIngestionId,
      operationId: id(name + "-source-ingestion-operation"),
      declaredFilename: name + ".png",
      createdAt: time(6),
      asset: {
        tenantId,
        identity: { designId, nationalEditionId, productionMasterId: masterId,
          productionMasterVersion: masterVersionRef, derivativeId: sourceDerivativeId, assetId: sourceAssetId },
        masterVersion: 1,
        role: "METHOD_DERIVATIVE",
        checksum: sourceChecksum,
        mimeType: "image/png",
        byteSize: BigInt(sourceBytes.length),
        storageReference: sourceReference,
        provenance: evidence(name + "-source-ingestion", 6),
        createdAt: time(6),
      },
    },
  })).ok, true);
  const sourceAcquisition = new DeterministicGalleryBinaryAcquisitionPort();
  sourceAcquisition.recordBytes(
    { tenantId, adapterKey: "opaque-source-storage-v1", storageReference: sourceReference },
    [sourceBytes], evidence(name + "-source-read", 7),
  );
  const sourceValidationId = id(name + "-source-validation");
  const sourceValidated = await validationService.validate(access(tenantId), {
    validationId: sourceValidationId,
    operationId: id(name + "-source-validation-operation"),
    ingestionAttemptId: sourceIngestionId,
    validatorVersion: "png-container-v1",
    provenance: evidence(name + "-source-validation", 7),
    createdAt: time(7),
  }, sourceAcquisition);
  assert.equal(sourceValidated.ok, true);
  assert.equal(sourceValidated.value.state, "VALID");
  assert.equal((await ingestion.startProcessing(access(tenantId), sourceIngestionId, 0, time(8))).ok, true);
  assert.equal((await ingestion.complete(access(tenantId), sourceIngestionId, 1, {
    storageReference: sourceReference,
    checksum: sourceChecksum,
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    validatedAt: time(9),
    evidence: evidence(name + "-source-complete", 9),
  }, time(9))).ok, true);

  const transformationId = id(name + "-transformation");
  assert.equal((await transformations.register(access(tenantId), {
    transformationId,
    operationId: id(name + "-transformation-operation"),
    validationId: sourceValidationId,
    recipe: { recipeVersion: "gallery-transformation-recipe/v1", kind: "CAPABILITY_PIPELINE",
      steps: [{ capability: "image.resize", parameters: { width: 32, height: 32, mode: "contain" } }] },
    provenance: evidence(name + "-transformation", 10), createdAt: time(10),
  })).ok, true);
  const executionId = id(name + "-execution");
  const executionSource = new DeterministicGalleryBinaryAcquisitionPort();
  executionSource.recordBytes(
    { tenantId, adapterKey: "opaque-source-storage-v1", storageReference: sourceReference },
    [sourceBytes], evidence(name + "-execution-read", 11),
  );
  const executed = await new GalleryTransformationExecutionService(
    executions, new SharpGalleryTransformationEngine(), () => time(12),
  ).execute(access(tenantId), {
    executionId,
    operationId: id(name + "-execution-operation"),
    transformationId,
    expectedTransformationVersion: 0,
    provenance: evidence(name + "-execution", 11),
    createdAt: time(11),
  }, executionSource);
  assert.equal(executed.ok, true);

  const outputAdapter = new DeterministicGalleryDurableStorageAdapter(adapterKey);
  const outputStorageOperationId = id(name + "-output-storage");
  const outputStorageRequest = {
    storageOperationId: outputStorageOperationId,
    operationId: id(name + "-output-storage-operation"),
    executionId,
    adapterKey,
    provenance: evidence(name + "-output-storage", 13),
    createdAt: time(13),
  };
  const stored = options.pendingOutput
    ? await storage.register(access(tenantId), {
      ...outputStorageRequest,
      transformationExecutionId: executionId,
      expected: { checksum: executed.value.output.checksum, mimeType: "image/png",
        byteSize: executed.value.output.byteCount },
      declaredFilename: "transformed-output.png",
    })
    : await new GalleryTransformationOutputStorageService(
      executions, storage, () => time(14),
    ).store(access(tenantId), outputStorageRequest, executed.outputBytes, outputAdapter);
  assert.equal(stored.ok, true);

  return {
    tenantId, designId, masterId, masterVersionRef, nationalEditionId, sourceAssetId,
    transformationId, executionId, outputAdapter, outputBytes: executed.outputBytes,
    outputStorageOperationId, outputStorageReference: stored.value.storageReference,
    request: {
      registrationId: id(name + "-registration"),
      operationId: id(name + "-registration-operation"),
      transformationId,
      executionId,
      expectedExecutionVersion: 1,
      sourceAssetId,
      expectedSourceMasterVersion: 1,
      outputStorageOperationId,
      outputIngestionAttemptId: id(name + "-output-ingestion"),
      outputIngestionOperationId: id(name + "-output-ingestion-operation"),
      outputValidationId: id(name + "-output-validation"),
      outputValidationOperationId: id(name + "-output-validation-operation"),
      expectedOutputValidationVersion: 1,
      validatorVersion: "png-container-v1",
      derivativeId: id(name + "-output-derivative"),
      assetId: id(name + "-output-asset"),
      provenance: evidence(name + "-registration", 15),
      createdAt: time(15),
    },
  };
}

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
  const migrations = await prisma.$queryRawUnsafe('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL');
  const migrationInventory = await import("node:fs/promises");
  const expectedMigrationNames = (
    await migrationInventory.readdir(
      new URL("../../prisma/migrations/", import.meta.url),
      { withFileTypes: true },
    )
  ).filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();

  assert.ok(expectedMigrationNames.length >= 39);
  assert.equal(migrations.length, expectedMigrationNames.length);
  assert.deepEqual(
    migrations.map(row => row.migration_name).sort(),
    expectedMigrationNames,
  );
  assert.equal(migrations.some((row) => row.migration_name === "20260908006000_gallery_transformation_derivative_registration"), true);
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.sharp, "0.35.6");
});
afterAll(async () => { await prisma.$disconnect(); });

test("verified 5B bytes pass Shift 3 validation and register exact immutable derivative lineage", async () => {
  const input = await fixture("happy");
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, true);
  assert.equal(result.validation.state, "VALID");
  assert.equal(result.value.sourceAssetId, input.sourceAssetId);
  assert.equal(result.value.transformationExecutionId, input.executionId);
  assert.equal(result.value.outputStorageOperationId, input.outputStorageOperationId);
  assert.equal(result.value.outputChecksum, sha256(input.outputBytes));
  assert.equal(result.value.masterVersion, 1);
  assert.equal(result.value.masterVersionRef, input.masterVersionRef);
  const asset = await prisma.galleryAsset.findUniqueOrThrow({ where: {
    tenantId_id: { tenantId: tenantA, id: input.request.assetId },
  } });
  assert.equal(asset.derivativeId, input.request.derivativeId);
  assert.equal(asset.storageReference, input.outputStorageReference);
});

test("exact response-loss replay returns the single durable registration", async () => {
  const input = await fixture("replay");
  const first = await registrationService.execute(access(), input.request, input.outputAdapter);
  const replay = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(first.ok, true);
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.value, first.value);
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: {
    tenantId: tenantA, transformationExecutionId: input.executionId,
  } }), 1);
});

test("concurrent identical completion converges on one derivative and one asset", async () => {
  const input = await fixture("concurrent");
  const results = await Promise.all([
    registrationService.execute(access(), input.request, input.outputAdapter),
    registrationService.execute(access(), input.request, input.outputAdapter),
  ]);
  assert.equal(results.every((result) => result.ok), true);
  assert.equal(results.filter((result) => result.replayed).length, 1);
  assert.equal(await prisma.galleryDerivative.count({ where: { tenantId: tenantA, id: input.request.derivativeId } }), 1);
  assert.equal(await prisma.galleryAsset.count({ where: { tenantId: tenantA, id: input.request.assetId } }), 1);
});

test("corrupted durable read-back fails exact acquisition and registers no derivative", async () => {
  const input = await fixture("corrupt");
  const corruptBytes = new Uint8Array(input.outputBytes);
  corruptBytes[corruptBytes.length - 1] ^= 1;
  input.outputAdapter.corrupt(tenantA, input.outputStorageReference, corruptBytes, {
    checksum: sha256(corruptBytes), mimeType: "image/png", byteCount: BigInt(corruptBytes.length),
  });
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, false);
  assert.equal(result.code, "OUTPUT_VALIDATION_REJECTED");
  assert.equal(result.validation.state, "FAILED");
  assert.equal(result.validation.failureCode, "READ_INTEGRITY_MISMATCH");
  assert.equal(await prisma.galleryDerivative.count({ where: { tenantId: tenantA, id: input.request.derivativeId } }), 0);
});

test("changed provider MIME metadata fails exact verified-object acquisition", async () => {
  const input = await fixture("mime-mismatch");
  input.outputAdapter.corrupt(tenantA, input.outputStorageReference, input.outputBytes, {
    checksum: sha256(input.outputBytes), mimeType: "image/jpeg", byteCount: BigInt(input.outputBytes.length),
  });
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, false);
  assert.equal(result.code, "OUTPUT_VALIDATION_REJECTED");
  assert.equal(result.validation.state, "FAILED");
  assert.equal(result.validation.failureCode, "READ_INTEGRITY_MISMATCH");
  assert.equal(await prisma.galleryDerivative.count({ where: { tenantId: tenantA, id: input.request.derivativeId } }), 0);
});

test("inaccessible durable output becomes FAILED and registers no derivative", async () => {
  const input = await fixture("missing");
  await input.outputAdapter.delete({ tenantId: tenantA, storageReference: input.outputStorageReference,
    signal: new AbortController().signal });
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, false);
  assert.equal(result.code, "OUTPUT_VALIDATION_REJECTED");
  assert.equal(result.validation.state, "FAILED");
  assert.equal(result.validation.failureCode, "OBJECT_MISSING");
  assert.equal(await prisma.galleryAsset.count({ where: { tenantId: tenantA, id: input.request.assetId } }), 0);
});

test("an uncertain read fails closed and a fresh validation attempt recovers without duplicate lineage", async () => {
  const input = await fixture("recovery");
  input.outputAdapter.failNext("get", "UNCERTAIN", "READ_TIMEOUT");
  const first = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(first.ok, false);
  assert.equal(first.code, "OUTPUT_VALIDATION_REJECTED");
  assert.equal(first.validation.state, "FAILED");
  assert.equal(first.validation.failureCode, "READ_TIMEOUT");
  const retry = await registrationService.execute(access(), {
    ...input.request,
    outputValidationId: id("recovery-output-validation-retry"),
    outputValidationOperationId: id("recovery-output-validation-operation-retry"),
    validatorVersion: "png-container-v1-retry",
  }, input.outputAdapter);
  assert.equal(retry.ok, true, retry.ok ? undefined
    : [retry.code, retry.validation?.state, retry.validation?.failureCode].join(":"));
  assert.equal(retry.validation.state, "VALID");
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: {
    tenantId: tenantA, transformationExecutionId: input.executionId,
  } }), 1);
});

test("unverified output storage is rejected before ingestion or validation", async () => {
  const input = await fixture("unverified", tenantA, { pendingOutput: true });
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, false);
  assert.equal(result.code, "STORAGE_NOT_VERIFIED");
  assert.equal(await prisma.galleryIngestionAttempt.count({ where: {
    tenantId: tenantA, id: input.request.outputIngestionAttemptId,
  } }), 0);
});

test("cross-tenant and missing authority cannot acquire or register output", async () => {
  const input = await fixture("authority");
  const forbidden = await registrationService.execute(access(tenantA, []), input.request, input.outputAdapter);
  const crossTenant = await registrationService.execute(access(tenantB), input.request, input.outputAdapter);
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.code, "FORBIDDEN");
  assert.equal(crossTenant.ok, false);
  assert.equal(crossTenant.code, "NOT_FOUND");
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: { id: input.request.registrationId } }), 0);
});

test("stale execution version and mismatched source identity fail closed", async () => {
  const input = await fixture("stale");
  const stale = await registrationService.execute(access(), { ...input.request, expectedExecutionVersion: 2 }, input.outputAdapter);
  const mismatched = await registrationService.execute(access(), { ...input.request,
    registrationId: id("stale-registration-2"), operationId: id("stale-operation-2"),
    sourceAssetId: id("stale-wrong-source") }, input.outputAdapter);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "INVALID_REQUEST");
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.code, "LINEAGE_INVALID");
});

test("wrong transformation, execution, storage, adapter, and missing provenance fail before registration", async () => {
  const input = await fixture("gate-attacks");
  const wrongTransformation = await registrationService.execute(access(), {
    ...input.request, transformationId: id("gate-wrong-transformation"),
  }, input.outputAdapter);
  const wrongExecution = await registrationService.execute(access(), {
    ...input.request, executionId: id("gate-wrong-execution"),
  }, input.outputAdapter);
  const wrongStorage = await registrationService.execute(access(), {
    ...input.request, outputStorageOperationId: id("gate-wrong-storage"),
  }, input.outputAdapter);
  const wrongAdapter = await registrationService.execute(access(), input.request,
    new DeterministicGalleryDurableStorageAdapter("another-opaque-adapter"));
  const missingProvenance = await registrationService.execute(access(), {
    ...input.request, provenance: { ...input.request.provenance, evidenceReference: "" },
  }, input.outputAdapter);
  assert.deepEqual([
    wrongTransformation.code, wrongExecution.code, wrongStorage.code, wrongAdapter.code, missingProvenance.code,
  ], ["INPUT_GATE_REJECTED", "NOT_FOUND", "STORAGE_NOT_VERIFIED", "INPUT_GATE_REJECTED", "INVALID_REQUEST"]);
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: {
    tenantId: tenantA, transformationExecutionId: input.executionId,
  } }), 0);
});

test("changed replay identity is rejected without creating parallel lineage", async () => {
  const input = await fixture("conflict");
  assert.equal((await registrationService.execute(access(), input.request, input.outputAdapter)).ok, true);
  const changed = await registrationService.execute(access(), { ...input.request, assetId: id("conflict-other-asset") }, input.outputAdapter);
  assert.equal(changed.ok, false);
  assert.equal(changed.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: { tenantId: tenantA,
    transformationExecutionId: input.executionId } }), 1);
});

test("a crash boundary after output validation resumes into one registration", async () => {
  const input = await fixture("resume");
  const request = input.request;
  const execution = await executions.get(access(), input.executionId);
  assert.equal(execution.ok, true);
  assert.equal((await bridge.bridge(access(), {
    storageOperationId: input.outputStorageOperationId,
    ingestion: { attemptId: request.outputIngestionAttemptId, operationId: request.outputIngestionOperationId,
      declaredFilename: "transformed-output.png", createdAt: request.createdAt,
      asset: { tenantId: tenantA, identity: { designId: input.designId, nationalEditionId: input.nationalEditionId,
        productionMasterId: input.masterId, productionMasterVersion: input.masterVersionRef,
        derivativeId: request.derivativeId, assetId: request.assetId }, masterVersion: 1,
        role: "METHOD_DERIVATIVE", checksum: execution.value.output.checksum, mimeType: "image/png",
        byteSize: execution.value.output.byteCount, storageReference: input.outputStorageReference,
        provenance: request.provenance, createdAt: request.createdAt } },
  })).ok, true);
  const prevalidated = await validationService.validate(access(), {
    validationId: request.outputValidationId, operationId: request.outputValidationOperationId,
    ingestionAttemptId: request.outputIngestionAttemptId, validatorVersion: request.validatorVersion,
    provenance: request.provenance, createdAt: request.createdAt,
  }, { acquire: (key) => input.outputAdapter.get({ tenantId: key.tenantId,
    storageReference: key.storageReference, maxByteCount: key.maxByteCount, signal: key.signal }).then((read) =>
      read.state === "FOUND" ? { state: "FOUND", reportedByteCount: read.metadata.byteCount,
        evidence: evidence("resume-manual-read", 20), chunks: { async *[Symbol.asyncIterator]() { yield read.bytes; } } }
        : { state: "MISSING", code: "OBJECT_MISSING", evidence: evidence("resume-manual-read", 20) }) });
  assert.equal(prevalidated.ok, true);
  assert.equal(prevalidated.value.state, "VALID");
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: { tenantId: tenantA,
    id: request.registrationId } }), 0);
  const resumed = await registrationService.execute(access(), request, input.outputAdapter);
  assert.equal(resumed.ok, true);
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: { tenantId: tenantA,
    id: request.registrationId } }), 1);
});

test("historical source version remains exact after a later master version is created", async () => {
  const input = await fixture("historical");
  assert.equal((await gallery.createMasterVersion(access(), 1, {
    tenantId: tenantA, masterId: input.masterId, version: 2, versionRef: id("historical-master-v2"),
    lifecycle: "ACTIVE", provenance: evidence("historical-v2", 18), createdAt: time(18),
  })).ok, true);
  const result = await registrationService.execute(access(), input.request, input.outputAdapter);
  assert.equal(result.ok, true);
  assert.equal(result.value.masterVersion, 1);
  assert.equal(result.value.masterVersionRef, input.masterVersionRef);
});

test("registration collision rolls back the new derivative and leaves validated evidence durable", async () => {
  const occupied = await fixture("occupied");
  const input = await fixture("rollback");
  const request = { ...input.request, assetId: occupied.sourceAssetId };
  const result = await registrationService.execute(access(), request, input.outputAdapter);
  assert.equal(result.ok, false);
  assert.equal(result.code, "LINEAGE_INVALID");
  assert.equal(result.validation.state, "VALID");
  assert.equal(await prisma.galleryDerivative.count({ where: {
    tenantId: tenantA, id: request.derivativeId,
  } }), 0);
  assert.equal(await prisma.galleryBinaryValidation.count({ where: {
    tenantId: tenantA, id: request.outputValidationId, state: "VALID",
  } }), 1);
});

test("database guards reject mutation and deletion of registered lineage", async () => {
  const input = await fixture("immutable");
  assert.equal((await registrationService.execute(access(), input.request, input.outputAdapter)).ok, true);
  await assert.rejects(prisma.$executeRawUnsafe(
    'UPDATE "GalleryTransformationDerivativeRegistration" SET "outputMimeType" = $1 WHERE "tenantId" = $2 AND "id" = $3',
    "image/jpeg", tenantA, input.request.registrationId,
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    'DELETE FROM "GalleryTransformationDerivativeRegistration" WHERE "tenantId" = $1 AND "id" = $2',
    tenantA, input.request.registrationId,
  ));
  assert.equal(await prisma.galleryTransformationDerivativeRegistration.count({ where: {
    tenantId: tenantA, id: input.request.registrationId,
  } }), 1);
});

test("provider-neutral orchestration contains no provider identifier", async () => {
  for (const relative of [
    "../../lib/gallery/transformation-derivative.ts",
    "../../lib/gallery/durable-storage.ts",
    "../../lib/gallery/binary-validation.ts",
  ]) {
    const source = await readFile(new URL(relative, import.meta.url), "utf8");
    assert.doesNotMatch(source, /cloudflare|\br2\b|s3client/i);
  }
});
