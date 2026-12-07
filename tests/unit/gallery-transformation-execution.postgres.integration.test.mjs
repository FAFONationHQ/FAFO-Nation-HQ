import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  DeterministicGalleryBinaryAcquisitionPort,
  PrismaGalleryBinaryValidationRepository,
} from "../../lib/gallery/binary-validation.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";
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
const validations = new PrismaGalleryBinaryValidationRepository(prisma);
const transformations = new PrismaGalleryTransformationRepository(prisma);
const executions = new PrismaGalleryTransformationExecutionRepository(prisma);
const sharpEngine = new SharpGalleryTransformationEngine();
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-transformation-execution-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-08T01:" + String(minute).padStart(2, "0") + ":00.000Z";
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
  result.writeUInt32BE(data.length, 0); type.copy(result, 4); Buffer.from(data).copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([type, Buffer.from(data)])), 8 + data.length);
  return result;
};
const png = () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 128]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

const recipe = (parameters = { width: 32, height: 32, mode: "contain" }, capability = "image.resize") => ({
  recipeVersion: "gallery-transformation-recipe/v1",
  kind: "CAPABILITY_PIPELINE",
  steps: [{ capability, parameters }],
});

async function lineage(name, tenantId) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const derivativeId = id(name + "-source-derivative");
  const versionRef = id(name + "-v1");
  assert.equal((await gallery.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"), currentVersion: 0, createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version", 2), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-source-derivative", 3), createdAt: time(3),
  })).ok, true);
  return { designId, masterId, derivativeId, versionRef };
}

async function ready(name, options = {}) {
  const tenantId = options.tenantId ?? tenantA;
  const sourceBytes = options.bytes ?? png();
  const scope = await lineage(name, tenantId);
  const storageOperationId = id(name + "-storage");
  const storageReference = id(name + "-opaque");
  const sourceChecksum = sha256(sourceBytes);
  assert.equal((await storage.register(access(tenantId), {
    storageOperationId,
    operationId: id(name + "-storage-operation"),
    adapterKey: "deterministic-execution-source",
    expected: { checksum: sourceChecksum, mimeType: "image/png", byteSize: BigInt(sourceBytes.length) },
    declaredFilename: name + ".png",
    provenance: evidence(name + "-storage", 4), createdAt: time(4),
  })).ok, true);
  assert.equal((await storage.verify(access(tenantId), storageOperationId, 0, {
    storageReference,
    storageReceipt: id(name + "-receipt"),
    checksum: sourceChecksum,
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    verifiedAt: time(6), evidence: evidence(name + "-storage-verified", 6),
  })).ok, true);
  const ingestionAttemptId = id(name + "-ingestion");
  assert.equal((await bridge.bridge(access(tenantId), {
    storageOperationId,
    ingestion: {
      attemptId: ingestionAttemptId,
      operationId: id(name + "-ingestion-operation"),
      declaredFilename: name + ".png",
      createdAt: time(7),
      asset: {
        tenantId,
        identity: {
          designId: scope.designId,
          nationalEditionId: id("edition-ca"),
          productionMasterId: scope.masterId,
          productionMasterVersion: scope.versionRef,
          derivativeId: scope.derivativeId,
          assetId: id(name + "-source-asset"),
        },
        masterVersion: 1,
        role: "METHOD_DERIVATIVE",
        checksum: sourceChecksum,
        mimeType: "image/png",
        byteSize: BigInt(sourceBytes.length),
        storageReference,
        provenance: evidence(name + "-ingestion", 7), createdAt: time(7),
      },
    },
  })).ok, true);
  const validationId = id(name + "-validation");
  assert.equal((await validations.register(access(tenantId), {
    validationId,
    operationId: id(name + "-validation-operation"),
    ingestionAttemptId,
    validatorVersion: "png-container-v1",
    provenance: evidence(name + "-validation", 8), createdAt: time(8),
  })).ok, true);
  assert.equal((await validations.finalize(access(tenantId), validationId, {
    state: "VALID",
    observedChecksum: sourceChecksum,
    observedByteCount: BigInt(sourceBytes.length),
    detectedFormat: "PNG",
    structuralFacts: {
      format: "PNG", width: 1, height: 1, bitDepth: 8, colorModel: "TRUECOLOR_ALPHA",
      formatSupportsAlpha: true, containsAlphaChannel: true, transparencyMetadataPresent: false,
      pixelsUseTransparency: "UNKNOWN", orientationMetadataPresent: false,
      structuralCompleteness: "CONTAINER_COMPLETE",
    },
    resultEvidence: {
      acquisition: evidence(name + "-validated-bytes", 9), validatorVersion: "png-container-v1",
      validatedAt: time(10), reason: id(name + "-valid"),
    },
    completedAt: time(10),
  })).ok, true);
  const transformationId = id(name + "-transformation");
  const transformed = await transformations.register(access(tenantId), {
    transformationId,
    operationId: id(name + "-transformation-operation"),
    validationId,
    recipe: options.recipe ?? recipe(),
    provenance: evidence(name + "-transformation", 11), createdAt: time(11),
  });
  assert.equal(transformed.ok, true);
  return { tenantId, transformationId, validationId, sourceBytes, storageReference,
    acquisitionKey: { tenantId, adapterKey: "deterministic-execution-source", storageReference } };
}

const executionRequest = (name, transformationId, options = {}) => ({
  executionId: options.executionId ?? id(name + "-execution"),
  operationId: options.operationId ?? id(name + "-execution-operation"),
  transformationId,
  expectedTransformationVersion: options.expectedTransformationVersion ?? 0,
  retryOfExecutionId: options.retryOfExecutionId,
  limits: options.limits,
  provenance: options.provenance ?? evidence(name + "-execution", 12),
  createdAt: options.createdAt ?? time(12),
});

const sourcePort = (input, bytes = input.sourceBytes, options = {}) => {
  const port = new DeterministicGalleryBinaryAcquisitionPort();
  port.recordBytes(input.acquisitionKey, options.chunks ?? [bytes], options.evidence ?? evidence("source-read", 13),
    options.reportedByteCount);
  return port;
};

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.sharp, "0.35.6");
  assert.equal(sharpEngine.capabilities.engineVersion, "sharp-0.35.6-libvips-8.18.8");
});

afterAll(async () => { await prisma.$disconnect(); });

test("Sharp execution is deterministic, replayable, and creates only in-memory output plus execution evidence", async () => {
  const input = await ready("success");
  const request = executionRequest("success", input.transformationId);
  const service = new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20));
  const before = {
    storage: await prisma.galleryStorageOperation.count({ where: { tenantId: tenantA } }),
    validations: await prisma.galleryBinaryValidation.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  };
  const first = await service.execute(access(), request, sourcePort(input));
  const replay = await new GalleryTransformationExecutionService(
    new PrismaGalleryTransformationExecutionRepository(prisma), new SharpGalleryTransformationEngine(), () => time(21),
  ).execute(access(), request, sourcePort(input, input.sourceBytes, { chunks: [input.sourceBytes.subarray(0, 8), input.sourceBytes.subarray(8)] }));
  assert.equal(first.ok, true); assert.equal(replay.ok, true);
  assert.equal(first.value.state, "ENGINE_SUCCEEDED"); assert.equal(first.value.version, 1);
  assert.equal(first.replayed, false); assert.equal(replay.replayed, true);
  assert.deepEqual(replay.outputBytes, first.outputBytes);
  assert.equal(first.value.output.checksum, sha256(first.outputBytes));
  assert.equal(first.value.output.mimeType, "image/png");
  assert.deepEqual({
    storage: await prisma.galleryStorageOperation.count({ where: { tenantId: tenantA } }),
    validations: await prisma.galleryBinaryValidation.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  }, before);
});

test("unsupported recipe capability fails without output authority", async () => {
  const input = await ready("unsupported", { recipe: recipe({ angle: 90 }, "image.rotate") });
  const result = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("unsupported", input.transformationId), sourcePort(input));
  assert.equal(result.ok, false); assert.equal(result.code, "ENGINE_FAILED");
  assert.equal(result.value.state, "FAILED"); assert.equal(result.value.output, undefined);
});

test("exact authoritative source checksum and byte count are reverified before Sharp", async () => {
  const input = await ready("integrity");
  const replacement = Buffer.from(input.sourceBytes); replacement[replacement.length - 1] ^= 0xff;
  const result = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("integrity", input.transformationId), sourcePort(input, replacement));
  assert.equal(result.ok, false); assert.equal(result.code, "SOURCE_INTEGRITY_MISMATCH");
  assert.equal(result.value.state, "FAILED");
});

test("malformed bytes rejected by Sharp never become execution success", async () => {
  const input = await ready("malformed", { bytes: Buffer.from("not-an-image") });
  const result = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("malformed", input.transformationId), sourcePort(input));
  assert.equal(result.ok, false); assert.equal(result.code, "ENGINE_FAILED");
  assert.equal(result.value.failureCode, "ENGINE_REJECTED_INPUT");
});

test("input, output, dimension, and pixel limits fail closed", async () => {
  const inputLimited = await ready("input-limit");
  const inputResult = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("input-limit", inputLimited.transformationId, {
      limits: { maxInputBytes: BigInt(inputLimited.sourceBytes.length - 1) },
    }), sourcePort(inputLimited));
  assert.equal(inputResult.code, "RESOURCE_LIMIT_REJECTED");

  const dimensionLimited = await ready("dimension-limit");
  const dimensionResult = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("dimension-limit", dimensionLimited.transformationId, {
      limits: { maxWidth: 16, maxHeight: 16, maxPixels: 256n },
    }), sourcePort(dimensionLimited));
  assert.equal(dimensionResult.code, "ENGINE_FAILED");

  const outputLimited = await ready("output-limit");
  const outputResult = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), executionRequest("output-limit", outputLimited.transformationId, {
      limits: { maxOutputBytes: 1n },
    }), sourcePort(outputLimited));
  assert.equal(outputResult.code, "ENGINE_FAILED");
});

test("timeout from a non-cooperative engine becomes terminal uncertainty", async () => {
  const input = await ready("timeout");
  const hangingEngine = {
    capabilities: sharpEngine.capabilities,
    transform: () => new Promise(() => {}),
  };
  const result = await new GalleryTransformationExecutionService(executions, hangingEngine)
    .execute(access(), executionRequest("timeout", input.transformationId, { limits: { timeoutMs: 5 } }), sourcePort(input));
  assert.equal(result.ok, false); assert.equal(result.code, "EXECUTION_UNCERTAIN");
  assert.equal(result.value.state, "UNCERTAIN"); assert.equal(result.value.output, undefined);
});

test("timeout from a non-cooperative source reader becomes terminal uncertainty", async () => {
  const input = await ready("source-timeout");
  const hangingSource = { acquire: () => new Promise(() => {}) };
  const result = await new GalleryTransformationExecutionService(executions, sharpEngine)
    .execute(access(), executionRequest("source-timeout", input.transformationId, {
      limits: { timeoutMs: 5 },
    }), hangingSource);
  assert.equal(result.ok, false); assert.equal(result.code, "EXECUTION_UNCERTAIN");
  assert.equal(result.value.state, "UNCERTAIN"); assert.equal(result.value.output, undefined);
});

test("orchestration independently rejects dishonest engine output evidence", async () => {
  const input = await ready("dishonest-output");
  const dishonestEngine = {
    capabilities: sharpEngine.capabilities,
    async transform() {
      const output = png();
      return {
        state: "SUCCEEDED", output: {
          bytes: output, checksum: "sha256:" + "0".repeat(64), byteCount: BigInt(output.length),
          mimeType: "image/png", width: 1, height: 1,
        },
        evidence: { engineKey: sharpEngine.capabilities.engineKey,
          engineVersion: sharpEngine.capabilities.engineVersion, completedAt: time(20) },
      };
    },
  };
  const result = await new GalleryTransformationExecutionService(executions, dishonestEngine, () => time(20))
    .execute(access(), executionRequest("dishonest-output", input.transformationId), sourcePort(input));
  assert.equal(result.ok, false); assert.equal(result.code, "ENGINE_FAILED");
  assert.equal(result.value.state, "FAILED"); assert.equal(result.value.failureCode, "ENGINE_OUTPUT_INVALID");
});

test("a duplicate concurrent request does not invoke the engine twice", async () => {
  const input = await ready("concurrent");
  let release;
  let started;
  const gate = new Promise((resolve) => { release = resolve; });
  const entered = new Promise((resolve) => { started = resolve; });
  let calls = 0;
  const gatedEngine = {
    capabilities: sharpEngine.capabilities,
    async transform(request) { calls += 1; started(); await gate; return sharpEngine.transform(request); },
  };
  const request = executionRequest("concurrent", input.transformationId);
  const firstService = new GalleryTransformationExecutionService(executions, gatedEngine, () => time(20));
  const secondClient = new PrismaClient();
  try {
    const firstPromise = firstService.execute(access(), request, sourcePort(input));
    await entered;
    const duplicate = await new GalleryTransformationExecutionService(
      new PrismaGalleryTransformationExecutionRepository(secondClient), gatedEngine, () => time(20),
    ).execute(access(), request, sourcePort(input));
    assert.equal(duplicate.ok, false); assert.equal(duplicate.code, "IN_PROGRESS");
    release();
    assert.equal((await firstPromise).ok, true);
    assert.equal(calls, 1);
    assert.equal(await prisma.galleryTransformationExecution.count({
      where: { tenantId: tenantA, operationId: request.operationId },
    }), 1);
  } finally { release?.(); await secondClient.$disconnect(); }
});

test("an expired claim becomes UNCERTAIN and an explicitly linked retry may execute", async () => {
  const input = await ready("retry");
  const original = executionRequest("retry-original", input.transformationId, { limits: { timeoutMs: 5 } });
  const claimed = await executions.claim(access(), original, sharpEngine.capabilities, time(20));
  assert.equal(claimed.ok, true); assert.equal(claimed.value.state, "CLAIMED");
  const expired = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(21))
    .execute(access(), original, sourcePort(input));
  assert.equal(expired.code, "EXECUTION_UNCERTAIN"); assert.equal(expired.value.state, "UNCERTAIN");
  const retry = executionRequest("retry-second", input.transformationId, {
    retryOfExecutionId: original.executionId,
  });
  const recovered = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(22))
    .execute(access(), retry, sourcePort(input));
  assert.equal(recovered.ok, true); assert.equal(recovered.value.state, "ENGINE_SUCCEEDED");
});

test("stale transformation CAS and changed execution material return typed conflicts", async () => {
  const input = await ready("cas-conflict");
  const stale = await executions.claim(access(), executionRequest("stale", input.transformationId, {
    expectedTransformationVersion: 1,
  }), sharpEngine.capabilities, time(20));
  assert.equal(stale.ok, false); assert.equal(stale.code, "STALE_STATE");
  const request = executionRequest("material-conflict", input.transformationId);
  assert.equal((await executions.claim(access(), request, sharpEngine.capabilities, time(20))).ok, true);
  const changed = await executions.claim(access(), { ...request, limits: { maxWidth: 100 } },
    sharpEngine.capabilities, time(20));
  assert.equal(changed.ok, false); assert.equal(changed.code, "IDEMPOTENCY_CONFLICT");
});

test("tenant crossover cannot read or execute another tenant's transformation", async () => {
  const input = await ready("tenant-b", { tenantId: tenantB });
  const request = executionRequest("tenant-b", input.transformationId);
  const result = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), request, sourcePort(input));
  assert.deepEqual(result, { ok: false, code: "NOT_FOUND" });
  const local = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(tenantB), request, sourcePort(input));
  assert.equal(local.ok, true);
  assert.deepEqual(await executions.get(access(), local.value.executionId), { ok: false, code: "NOT_FOUND" });
});

test("database blocks identity mutation, false lifecycle claims, terminal mutation, and deletion", async () => {
  const input = await ready("sql-guard");
  const request = executionRequest("sql-guard", input.transformationId);
  const completed = await new GalleryTransformationExecutionService(executions, sharpEngine, () => time(20))
    .execute(access(), request, sourcePort(input));
  assert.equal(completed.ok, true);
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationExecution" SET "operationId" = $3 WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, request.executionId, id("mutated-operation"),
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationExecution" SET "state" = 'CLAIMED', "version" = 2 WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, request.executionId,
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    `DELETE FROM "GalleryTransformationExecution" WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, request.executionId,
  ));
  const bypass = executionRequest("sql-bypass", input.transformationId);
  const claimed = await executions.claim(access(), bypass, sharpEngine.capabilities, time(21));
  assert.equal(claimed.ok, true);
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationExecution" SET "state" = 'ENGINE_SUCCEEDED', "version" = 1, "outputChecksum" = $3, "outputByteCount" = 10, "outputMimeType" = 'image/png', "outputWidth" = 1, "outputHeight" = 1, "resultEvidence" = '{}'::jsonb, "updatedAt" = $4::timestamp, "completedAt" = $4::timestamp WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, bypass.executionId, "sha256:" + "1".repeat(64), time(21),
  ));
});
