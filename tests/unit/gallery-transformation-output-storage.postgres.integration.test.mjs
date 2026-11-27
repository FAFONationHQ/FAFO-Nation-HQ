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
import {
  CloudflareR2GalleryStorageAdapter,
  CLOUDFLARE_R2_ADAPTER_KEY,
  cloudflareR2ConfigurationFromEnvironment,
} from "../../lib/gallery/cloudflare-r2-storage-adapter.ts";
import {
  DeterministicGalleryDurableStorageAdapter,
  GalleryTransformationOutputStorageService,
  galleryDurableStorageReference,
} from "../../lib/gallery/durable-storage.ts";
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
const engine = new SharpGalleryTransformationEngine();
const outputService = new GalleryTransformationOutputStorageService(executions, storage, () => time(30));
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-output-storage-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-08T02:" + String(minute).padStart(2, "0") + ":00.000Z";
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

async function lineage(name, tenantId = tenantA) {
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

async function successfulExecution(name, tenantId = tenantA) {
  const sourceBytes = png();
  const scope = await lineage(name, tenantId);
  const sourceStorageId = id(name + "-source-storage");
  const sourceReference = id(name + "-source-reference");
  const sourceChecksum = sha256(sourceBytes);
  assert.equal((await storage.register(access(tenantId), {
    storageOperationId: sourceStorageId, operationId: id(name + "-source-storage-operation"),
    adapterKey: "deterministic-execution-source",
    expected: { checksum: sourceChecksum, mimeType: "image/png", byteSize: BigInt(sourceBytes.length) },
    declaredFilename: name + ".png", provenance: evidence(name + "-source-storage", 4), createdAt: time(4),
  })).ok, true);
  assert.equal((await storage.verify(access(tenantId), sourceStorageId, 0, {
    storageReference: sourceReference, storageReceipt: id(name + "-source-receipt"), checksum: sourceChecksum,
    mimeType: "image/png", byteSize: BigInt(sourceBytes.length), verifiedAt: time(5),
    evidence: evidence(name + "-source-verified", 5),
  })).ok, true);
  const ingestionId = id(name + "-ingestion");
  assert.equal((await bridge.bridge(access(tenantId), {
    storageOperationId: sourceStorageId,
    ingestion: {
      attemptId: ingestionId, operationId: id(name + "-ingestion-operation"), declaredFilename: name + ".png",
      createdAt: time(6), asset: {
        tenantId, identity: { designId: scope.designId, nationalEditionId: id("edition-ca"),
          productionMasterId: scope.masterId, productionMasterVersion: scope.versionRef,
          derivativeId: scope.derivativeId, assetId: id(name + "-source-asset") },
        masterVersion: 1, role: "METHOD_DERIVATIVE", checksum: sourceChecksum, mimeType: "image/png",
        byteSize: BigInt(sourceBytes.length), storageReference: sourceReference,
        provenance: evidence(name + "-ingestion", 6), createdAt: time(6),
      },
    },
  })).ok, true);
  const validationId = id(name + "-validation");
  assert.equal((await validations.register(access(tenantId), {
    validationId, operationId: id(name + "-validation-operation"), ingestionAttemptId: ingestionId,
    validatorVersion: "png-container-v1", provenance: evidence(name + "-validation", 7), createdAt: time(7),
  })).ok, true);
  assert.equal((await validations.finalize(access(tenantId), validationId, {
    state: "VALID", observedChecksum: sourceChecksum, observedByteCount: BigInt(sourceBytes.length),
    detectedFormat: "PNG", structuralFacts: { format: "PNG", width: 1, height: 1, bitDepth: 8,
      colorModel: "TRUECOLOR_ALPHA", formatSupportsAlpha: true, containsAlphaChannel: true,
      transparencyMetadataPresent: false, pixelsUseTransparency: "UNKNOWN", orientationMetadataPresent: false,
      structuralCompleteness: "CONTAINER_COMPLETE" },
    resultEvidence: { acquisition: evidence(name + "-validated-bytes", 8), validatorVersion: "png-container-v1",
      validatedAt: time(8), reason: id(name + "-valid") }, completedAt: time(8),
  })).ok, true);
  const transformationId = id(name + "-transformation");
  assert.equal((await transformations.register(access(tenantId), {
    transformationId, operationId: id(name + "-transformation-operation"), validationId,
    recipe: { recipeVersion: "gallery-transformation-recipe/v1", kind: "CAPABILITY_PIPELINE",
      steps: [{ capability: "image.resize", parameters: { width: 32, height: 32, mode: "contain" } }] },
    provenance: evidence(name + "-transformation", 9), createdAt: time(9),
  })).ok, true);
  const executionId = id(name + "-execution");
  const source = new DeterministicGalleryBinaryAcquisitionPort();
  source.recordBytes({ tenantId, adapterKey: "deterministic-execution-source", storageReference: sourceReference },
    [sourceBytes], evidence(name + "-source-read", 10));
  const executed = await new GalleryTransformationExecutionService(executions, engine, () => time(11)).execute(
    access(tenantId), { executionId, operationId: id(name + "-execution-operation"), transformationId,
      expectedTransformationVersion: 0, provenance: evidence(name + "-execution", 10), createdAt: time(10) }, source,
  );
  assert.equal(executed.ok, true);
  return { tenantId, executionId, outputBytes: executed.outputBytes, output: executed.value.output };
}

const storageRequest = (name, executionId, options = {}) => ({
  storageOperationId: options.storageOperationId ?? id(name + "-output-storage"),
  operationId: options.operationId ?? id(name + "-output-operation"),
  executionId,
  adapterKey: options.adapterKey ?? CLOUDFLARE_R2_ADAPTER_KEY,
  retryOfStorageOperationId: options.retryOfStorageOperationId,
  provenance: options.provenance ?? evidence(name + "-output", 12),
  createdAt: options.createdAt ?? time(12),
});

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  assert.match(pkg.dependencies["@aws-sdk/client-s3"], /^\d+\.\d+\.\d+$/);
});
afterAll(async () => { await prisma.$disconnect(); });

test("successful 5A bytes become one VERIFIED durable write with exact read-back and replay", async () => {
  const input = await successfulExecution("success");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const request = storageRequest("success", input.executionId);
  const downstreamBefore = {
    ingestions: await prisma.galleryIngestionAttempt.count({ where: { tenantId: tenantA } }),
    validations: await prisma.galleryBinaryValidation.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
  };
  const first = await outputService.store(access(), request, input.outputBytes, adapter);
  const replay = await new GalleryTransformationOutputStorageService(
    new PrismaGalleryTransformationExecutionRepository(prisma), new PrismaGalleryStorageRepository(prisma), () => time(31),
  ).store(access(), request, input.outputBytes, adapter);
  assert.equal(first.ok, true); assert.equal(replay.ok, true);
  assert.equal(first.value.state, "VERIFIED"); assert.equal(first.value.transformationExecutionId, input.executionId);
  assert.equal(first.value.observed.checksum, input.output.checksum);
  assert.deepEqual(first.outputBytes, input.outputBytes); assert.deepEqual(replay.outputBytes, input.outputBytes);
  assert.equal(replay.replayed, true);
  assert.deepEqual({
    ingestions: await prisma.galleryIngestionAttempt.count({ where: { tenantId: tenantA } }),
    validations: await prisma.galleryBinaryValidation.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
  }, downstreamBefore);
});

test("caller replacement bytes are rejected before a storage operation or provider write", async () => {
  const input = await successfulExecution("replacement");
  const result = await outputService.store(access(), storageRequest("replacement", input.executionId),
    new Uint8Array([1, 2, 3]), new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY));
  assert.equal(result.ok, false); assert.equal(result.code, "OUTPUT_INTEGRITY_MISMATCH");
  assert.equal(await prisma.galleryStorageOperation.count({
    where: { tenantId: tenantA, transformationExecutionId: input.executionId },
  }), 0);
});

test("ambiguous provider response is reconciled by head and exact read-back", async () => {
  const input = await successfulExecution("response-loss");
  const inner = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const adapter = {
    adapterKey: inner.adapterKey,
    async put(value) { await inner.put(value); return { state: "UNCERTAIN", code: "RESPONSE_LOST" }; },
    head: (value) => inner.head(value), get: (value) => inner.get(value), delete: (value) => inner.delete(value),
  };
  const result = await outputService.store(access(), storageRequest("response-loss", input.executionId),
    input.outputBytes, adapter);
  assert.equal(result.ok, true); assert.equal(result.value.state, "VERIFIED"); assert.equal(result.value.version, 2);
  assert.equal(result.value.uncertainty.code, "RESPONSE_LOST");
});

test("a crash-shaped PENDING row plus existing object replays without another write", async () => {
  const input = await successfulExecution("crash-recovery");
  const request = storageRequest("crash-recovery", input.executionId);
  const reference = galleryDurableStorageReference(tenantA, input.executionId, input.output.checksum);
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  await adapter.put({ tenantId: tenantA, storageReference: reference, bytes: input.outputBytes,
    metadata: { checksum: input.output.checksum, mimeType: "image/png", byteCount: input.output.byteCount } });
  assert.equal((await storage.register(access(), {
    storageOperationId: request.storageOperationId, operationId: request.operationId,
    transformationExecutionId: input.executionId, adapterKey: CLOUDFLARE_R2_ADAPTER_KEY,
    expected: { checksum: input.output.checksum, mimeType: "image/png", byteSize: input.output.byteCount },
    declaredFilename: "transformed-output.png", provenance: request.provenance, createdAt: request.createdAt,
  })).ok, true);
  adapter.failNext("put", "FAILED", "PUT_MUST_NOT_RUN");
  const result = await outputService.store(access(), request, input.outputBytes, adapter);
  assert.equal(result.ok, true); assert.equal(result.value.state, "VERIFIED");
});

test("read-back mismatch becomes ORPHANED and cleanup is explicit, retryable, and verified", async () => {
  const input = await successfulExecution("orphan");
  const inner = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const bad = new Uint8Array(input.outputBytes); bad[bad.length - 1] ^= 0xff;
  const adapter = {
    adapterKey: inner.adapterKey,
    put: (value) => inner.put(value), head: (value) => inner.head(value), delete: (value) => inner.delete(value),
    async get(value) { const read = await inner.get(value); return read.state === "FOUND" ? { ...read, bytes: bad } : read; },
  };
  const request = storageRequest("orphan", input.executionId);
  const result = await outputService.store(access(), request, input.outputBytes, adapter);
  assert.equal(result.ok, false); assert.equal(result.code, "READ_BACK_MISMATCH");
  assert.equal(result.value.state, "ORPHANED");
  inner.failNext("delete", "UNCERTAIN", "DELETE_TIMEOUT");
  const failedCleanup = await outputService.cleanup(access(), request.storageOperationId,
    evidence("cleanup", 14), time(14), inner);
  assert.equal(failedCleanup.ok, false); assert.equal(failedCleanup.code, "DELETE_TIMEOUT");
  assert.equal(failedCleanup.value.state, "CLEANUP_PENDING");
  const cleaned = await outputService.cleanup(access(), request.storageOperationId,
    evidence("cleanup-replay", 15), time(15), inner);
  assert.equal(cleaned.ok, true); assert.equal(cleaned.code, "CLEANUP_VERIFIED");
});

test("missing objects and provider uncertainty never become VERIFIED", async () => {
  const input = await successfulExecution("uncertain");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  adapter.failNext("put", "UNCERTAIN", "WRITE_TIMEOUT");
  const result = await outputService.store(access(), storageRequest("uncertain", input.executionId),
    input.outputBytes, adapter);
  assert.equal(result.ok, false); assert.equal(result.code, "STORAGE_UNCERTAIN");
  assert.equal(result.value.state, "UNCERTAIN");
  adapter.failNext("put", "FAILED", "REPLAY_MUST_NOT_REWRITE");
  const replay = await outputService.store(access(), storageRequest("uncertain", input.executionId),
    input.outputBytes, adapter);
  assert.equal(replay.ok, false); assert.equal(replay.value.state, "UNCERTAIN");
  const reference = galleryDurableStorageReference(tenantA, input.executionId, input.output.checksum);
  const sentinel = await adapter.put({ tenantId: tenantA, storageReference: reference, bytes: input.outputBytes,
    metadata: { checksum: input.output.checksum, mimeType: "image/png", byteCount: input.output.byteCount } });
  assert.equal(sentinel.state, "FAILED"); assert.equal(sentinel.code, "REPLAY_MUST_NOT_REWRITE");
});

test("a non-cooperative provider call is bounded and becomes durable uncertainty", async () => {
  const input = await successfulExecution("provider-timeout");
  const hanging = {
    adapterKey: CLOUDFLARE_R2_ADAPTER_KEY,
    put: () => new Promise(() => {}),
    head: () => new Promise(() => {}),
    get: () => new Promise(() => {}),
    delete: () => new Promise(() => {}),
  };
  const service = new GalleryTransformationOutputStorageService(executions, storage, () => time(30), 5);
  const started = Date.now();
  const result = await service.store(access(), storageRequest("provider-timeout", input.executionId),
    input.outputBytes, hanging);
  assert.equal(result.ok, false); assert.equal(result.code, "STORAGE_UNCERTAIN");
  assert.equal(result.value.state, "UNCERTAIN"); assert.equal(result.value.uncertainty.code, "PROVIDER_TIMEOUT");
  assert.ok(Date.now() - started < 500);
});

test("concurrent duplicates converge on one VERIFIED operation and object identity", async () => {
  const input = await successfulExecution("concurrent-output");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const request = storageRequest("concurrent-output", input.executionId);
  const results = await Promise.all([
    outputService.store(access(), request, input.outputBytes, adapter),
    outputService.store(access(), request, input.outputBytes, adapter),
  ]);
  assert.equal(results.every((result) => result.ok), true);
  assert.equal(new Set(results.map((result) => result.value.storageOperationId)).size, 1);
  assert.equal(new Set(results.map((result) => result.value.storageReference)).size, 1);
  assert.equal(await prisma.galleryStorageOperation.count({
    where: { tenantId: tenantA, transformationExecutionId: input.executionId },
  }), 1);
});

test("known terminal write failure permits only an explicit linked retry", async () => {
  const input = await successfulExecution("failed-retry");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const firstRequest = storageRequest("failed-retry", input.executionId);
  adapter.failNext("put", "FAILED", "PROVIDER_REJECTED");
  const failed = await outputService.store(access(), firstRequest, input.outputBytes, adapter);
  assert.equal(failed.ok, false); assert.equal(failed.value.state, "FAILED");
  const retry = await outputService.store(access(), {
    ...firstRequest,
    storageOperationId: id("failed-retry-output-storage-2"),
    operationId: id("failed-retry-output-operation-2"),
    retryOfStorageOperationId: firstRequest.storageOperationId,
  }, input.outputBytes, adapter);
  assert.equal(retry.ok, true); assert.equal(retry.value.state, "VERIFIED");
  assert.equal(retry.value.retryOfStorageOperationId, firstRequest.storageOperationId);
});

test("unexpected existing object cannot be overwritten and is recorded as ORPHANED", async () => {
  const input = await successfulExecution("existing-conflict");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const reference = galleryDurableStorageReference(tenantA, input.executionId, input.output.checksum);
  adapter.corrupt(tenantA, reference, new Uint8Array([9]), {
    checksum: "sha256:" + "9".repeat(64), mimeType: "image/png", byteCount: 1n,
  });
  const result = await outputService.store(access(), storageRequest("existing-conflict", input.executionId),
    input.outputBytes, adapter);
  assert.equal(result.ok, false); assert.equal(result.code, "READ_BACK_MISMATCH");
  assert.equal(result.value.state, "ORPHANED");
});

test("tenant crossover and changed idempotent material fail closed", async () => {
  const input = await successfulExecution("tenant");
  const adapter = new DeterministicGalleryDurableStorageAdapter(CLOUDFLARE_R2_ADAPTER_KEY);
  const request = storageRequest("tenant", input.executionId);
  const denied = await outputService.store(access(tenantB), request, input.outputBytes, adapter);
  assert.equal(denied.ok, false); assert.equal(denied.code, "NOT_FOUND");
  assert.equal((await outputService.store(access(), request, input.outputBytes, adapter)).ok, true);
  const changed = await outputService.store(access(), { ...request, createdAt: time(13) }, input.outputBytes, adapter);
  assert.equal(changed.ok, false); assert.equal(changed.code, "INVALID_REQUEST");
});

test("R2 config fails closed without exposing credential values", () => {
  assert.throws(() => cloudflareR2ConfigurationFromEnvironment({
    R2_ACCOUNT_ID: "a".repeat(32), R2_BUCKET: "gallery-output",
    R2_ACCESS_KEY_ID: "secret-access-id",
  }), (error) => error.message === "R2_CONFIGURATION_INVALID" && !error.message.includes("secret-access-id"));
});

test("R2 adapter uses conditional deterministic keys, metadata SHA-256, and ignores ETag identity", async () => {
  const calls = [];
  const bytes = new Uint8Array([1, 2, 3]);
  const checksumHex = createHash("sha256").update(bytes).digest("hex");
  const client = { async send(command) {
    calls.push(command);
    if (command.constructor.name === "HeadObjectCommand") return {
      ContentLength: 3, ContentType: "image/png", ETag: '"not-a-sha256"',
      Metadata: { "nrdc-sha256": checksumHex, "nrdc-byte-count": "3" },
    };
    if (command.constructor.name === "GetObjectCommand") return {
      ContentLength: 3, ContentType: "image/png", ETag: '"not-a-sha256"',
      Metadata: { "nrdc-sha256": checksumHex, "nrdc-byte-count": "3" },
      Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) },
    };
    return {};
  } };
  const adapter = new CloudflareR2GalleryStorageAdapter("gallery-output", client);
  const reference = "gallery-object-v1:" + "b".repeat(64);
  const metadata = { checksum: "sha256:" + checksumHex, mimeType: "image/png", byteCount: 3n };
  assert.equal((await adapter.put({ tenantId: "tenant/raw/../escape", storageReference: reference,
    bytes, metadata })).state, "STORED");
  const observed = await adapter.head({ tenantId: "tenant/raw/../escape", storageReference: reference });
  assert.equal(observed.state, "FOUND"); assert.equal(observed.metadata.checksum, metadata.checksum);
  const putInput = calls[0].input;
  assert.equal(putInput.IfNoneMatch, "*"); assert.equal(putInput.Metadata["nrdc-sha256"], checksumHex);
  assert.equal(putInput.Key.includes("tenant/raw"), false); assert.equal(putInput.Key.includes(".."), false);
});

test("database rejects direct linked output rows that spoof successful execution evidence", async () => {
  const input = await successfulExecution("sql-guard");
  await assert.rejects(prisma.$executeRawUnsafe(`
    INSERT INTO "GalleryStorageOperation"
      ("tenantId","id","operationId","requestFingerprint","transformationExecutionId","adapterKey","state","version",
       "expectedChecksum","expectedMimeType","expectedByteSize","declaredFilename","provenance","createdAt","updatedAt")
    VALUES ($1,$2,$3,$4,$5,$6,'PENDING',0,$7,'image/png',$8,'transformed-output.png',$9::jsonb,$10,$10)
  `, tenantA, id("sql-spoof-storage"), id("sql-spoof-operation"), "f".repeat(64), input.executionId,
  CLOUDFLARE_R2_ADAPTER_KEY, "sha256:" + "0".repeat(64), input.output.byteCount,
  JSON.stringify(evidence("sql-spoof", 12)), new Date(time(12))));
});

test("R2 SDK dependency is exact and provider imports are confined to the adapter", async () => {
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  assert.match(pkg.dependencies["@aws-sdk/client-s3"], /^\d+\.\d+\.\d+$/);
  const durableSource = await readFile(new URL("../../lib/gallery/durable-storage.ts", import.meta.url), "utf8");
  const storageSource = await readFile(new URL("../../lib/gallery/storage.ts", import.meta.url), "utf8");
  assert.equal(durableSource.includes("@aws-sdk"), false); assert.equal(storageSource.includes("@aws-sdk"), false);
});
