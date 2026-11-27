import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  DeterministicGalleryBinaryAcquisitionPort,
  GalleryBinaryValidationService,
  PrismaGalleryBinaryValidationRepository,
} from "../../lib/gallery/binary-validation.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const storage = new PrismaGalleryStorageRepository(prisma);
const bridge = new PrismaGalleryStorageIngestionBridge(prisma);
const validationRepository = new PrismaGalleryBinaryValidationRepository(prisma);
const validation = new GalleryBinaryValidationService(validationRepository, () => "2026-09-08T00:20:00.000Z");
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-binary-validation-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-08T00:" + String(minute).padStart(2, "0") + ":00.000Z";
const evidence = (name, minute = 0) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(minute),
});
const sha256 = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[n] = value >>> 0;
  }
  return table;
})();
const crc32 = (bytes) => {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
};
const pngChunk = (type, data) => {
  const name = Buffer.from(type, "ascii");
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  name.copy(result, 4);
  Buffer.from(data).copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([name, Buffer.from(data)])), 8 + data.length);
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

async function lineage(name, tenantId = tenantA) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const derivativeId = id(name + "-derivative");
  const versionRef = id(name + "-v1");
  assert.equal((await gallery.createDesign(access(tenantId), {
    tenantId, designId, createdAt: time(0),
  })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"), currentVersion: 0,
    createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version"), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-derivative"), createdAt: time(3),
  })).ok, true);
  return { designId, masterId, derivativeId, versionRef };
}

async function context(name, bytes, options = {}) {
  const tenantId = options.tenantId ?? tenantA;
  const scope = await lineage(name, tenantId);
  const storageOperationId = options.storageOperationId ?? id(name + "-storage");
  const storageOperation = options.storageOperation ?? id(name + "-storage-operation");
  const storageReference = options.storageReference ?? id(name + "-opaque");
  const checksum = options.checksum ?? sha256(bytes);
  const byteCount = options.byteCount ?? BigInt(bytes.length);
  const filename = options.filename ?? name + ".png";
  const registered = await storage.register(access(tenantId), {
    storageOperationId,
    operationId: storageOperation,
    adapterKey: "deterministic-binary-reference",
    expected: { checksum, mimeType: options.mimeType ?? "image/png", byteSize: byteCount },
    declaredFilename: filename,
    provenance: evidence(name + "-storage-request"),
    createdAt: time(4),
  });
  assert.equal(registered.ok, true);
  const verified = await storage.verify(access(tenantId), storageOperationId, 0, {
    storageReference,
    storageReceipt: id(name + "-receipt"),
    checksum,
    mimeType: options.mimeType ?? "image/png",
    byteSize: byteCount,
    verifiedAt: time(6),
    evidence: evidence(name + "-storage-verified", 6),
  });
  assert.equal(verified.ok, true);
  const ingestionAttemptId = options.ingestionAttemptId ?? id(name + "-ingestion");
  const bridged = await bridge.bridge(access(tenantId), {
    storageOperationId,
    ingestion: {
      attemptId: ingestionAttemptId,
      operationId: options.ingestionOperationId ?? id(name + "-ingestion-operation"),
      declaredFilename: filename,
      createdAt: time(7),
      asset: {
        tenantId,
        identity: {
          designId: scope.designId,
          nationalEditionId: id("edition-ca"),
          productionMasterId: scope.masterId,
          productionMasterVersion: scope.versionRef,
          derivativeId: scope.derivativeId,
          assetId: id(name + "-asset"),
        },
        masterVersion: 1,
        role: "METHOD_DERIVATIVE",
        checksum,
        mimeType: options.mimeType ?? "image/png",
        byteSize: byteCount,
        storageReference,
        provenance: evidence(name + "-ingestion"),
        createdAt: time(7),
      },
    },
  });
  assert.equal(bridged.ok, true);
  return { tenantId, scope, storageOperationId, storageReference, ingestionAttemptId,
    ingestion: bridged.value, checksum, byteCount };
}

const request = (name, input, options = {}) => ({
  validationId: options.validationId ?? id(name + "-validation"),
  operationId: options.operationId ?? id(name + "-validation-operation"),
  ingestionAttemptId: input.ingestionAttemptId,
  validatorVersion: options.validatorVersion ?? "png-container-v1",
  limits: options.limits,
  provenance: options.provenance ?? evidence(name + "-validation-request", 8),
  createdAt: options.createdAt ?? time(8),
});

const acquireKey = (input) => ({
  tenantId: input.tenantId,
  adapterKey: "deterministic-binary-reference",
  storageReference: input.storageReference,
});

const validateBytes = async (name, input, bytes, options = {}) => {
  const port = options.port ?? new DeterministicGalleryBinaryAcquisitionPort();
  port.recordBytes(acquireKey(input), options.chunks ?? [bytes], evidence(name + "-acquired", 9),
    options.reportedByteCount);
  const result = await validation.validate(access(input.tenantId), request(name, input, options), port);
  return { result, port };
};

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("streamed PNG validation persists exact digest, byte count, bounded structural facts, and no authority", async () => {
  const bytes = png();
  const input = await context("valid-png", bytes);
  const before = {
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualification: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  };
  const { result } = await validateBytes("valid-png", input, bytes, {
    chunks: [bytes.subarray(0, 5), bytes.subarray(5, 29), bytes.subarray(29)],
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.state, "VALID");
  assert.equal(result.value.observedChecksum, sha256(bytes));
  assert.equal(result.value.observedByteCount, BigInt(bytes.length));
  assert.deepEqual(result.value.structuralFacts, {
    format: "PNG", width: 1, height: 1, bitDepth: 8, colorModel: "TRUECOLOR_ALPHA",
    formatSupportsAlpha: true, containsAlphaChannel: true,
    transparencyMetadataPresent: false, pixelsUseTransparency: "UNKNOWN",
    orientationMetadataPresent: false, structuralCompleteness: "CONTAINER_COMPLETE",
  });
  assert.deepEqual({
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualification: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  }, before);
});

test("filename and MIME assertions cannot override observed unknown or unsupported bytes", async () => {
  const random = Buffer.from("not an image");
  const randomInput = await context("spoof-random", random, { filename: "claimed.png", mimeType: "image/png" });
  const unknown = (await validateBytes("spoof-random", randomInput, random)).result;
  assert.equal(unknown.value.state, "UNKNOWN");
  assert.equal(unknown.value.detectedFormat, undefined);

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
  const jpegInput = await context("spoof-jpeg", jpeg, { filename: "claimed.png", mimeType: "image/png" });
  const unsupported = (await validateBytes("spoof-jpeg", jpegInput, jpeg)).result;
  assert.equal(unsupported.value.state, "UNSUPPORTED");
  assert.equal(unsupported.value.detectedFormat, "JPEG");
});

test("valid PNG signature with truncated structure and CRC corruption are invalid for distinct reasons", async () => {
  const valid = png();
  const truncated = valid.subarray(0, valid.length - 2);
  const truncatedInput = await context("truncated", truncated);
  const truncatedResult = (await validateBytes("truncated", truncatedInput, truncated)).result;
  assert.equal(truncatedResult.value.state, "INVALID");
  assert.equal(truncatedResult.value.failureCode, "TRUNCATED");

  const corrupt = Buffer.from(valid);
  corrupt[corrupt.length - 1] ^= 0xff;
  const corruptInput = await context("malformed", corrupt);
  const malformed = (await validateBytes("malformed", corruptInput, corrupt)).result;
  assert.equal(malformed.value.state, "INVALID");
  assert.equal(malformed.value.failureCode, "MALFORMED");
});

test("zero bytes, observed byte-count mismatch, provider count mismatch, and checksum mismatch fail safely", async () => {
  const empty = Buffer.alloc(0);
  const zeroInput = await context("zero", empty, { byteCount: 1n });
  assert.equal((await validateBytes("zero", zeroInput, empty)).result.value.failureCode, "ZERO_BYTE");

  const bytes = png();
  const countInput = await context("count-mismatch", bytes, { byteCount: BigInt(bytes.length + 1) });
  assert.equal((await validateBytes("count-mismatch", countInput, bytes)).result.value.failureCode,
    "BYTE_COUNT_MISMATCH");

  const reportedInput = await context("reported-mismatch", bytes);
  assert.equal((await validateBytes("reported-mismatch", reportedInput, bytes, {
    reportedByteCount: BigInt(bytes.length + 1),
  })).result.value.failureCode, "BYTE_COUNT_MISMATCH");

  const checksumInput = await context("checksum-mismatch", bytes, { checksum: "sha256:" + "0".repeat(64) });
  assert.equal((await validateBytes("checksum-mismatch", checksumInput, bytes)).result.value.failureCode,
    "CHECKSUM_MISMATCH");
});

test("resource ceiling produces indeterminate evidence without reading an unbounded object", async () => {
  const bytes = png();
  const input = await context("resource-limit", bytes);
  const { result } = await validateBytes("resource-limit", input, bytes, {
    chunks: [bytes.subarray(0, 40), bytes.subarray(40)],
    limits: { maxByteCount: 50n, maxProbeBytes: 64, timeoutMs: 1000 },
  });
  assert.equal(result.value.state, "INDETERMINATE");
  assert.equal(result.value.failureCode, "RESOURCE_LIMIT_EXCEEDED");
  assert.equal(result.value.observedChecksum, undefined);
});

test("missing, inaccessible, uncertain, and failed retrieval remain operational failures", async () => {
  for (const state of ["MISSING", "INACCESSIBLE", "UNCERTAIN", "FAILED"]) {
    const name = "acquisition-" + state.toLowerCase();
    const bytes = png();
    const input = await context(name, bytes);
    const port = new DeterministicGalleryBinaryAcquisitionPort();
    port.record(acquireKey(input), { state, code: state + "_OBJECT", evidence: evidence(name, 9) });
    const result = await validation.validate(access(), request(name, input), port);
    assert.equal(result.value.state, "FAILED");
    assert.equal(result.value.failureCode, state + "_OBJECT");
  }
});

test("timeout cancellation is explicit operational failure", async () => {
  const bytes = png();
  const input = await context("timeout", bytes);
  const port = new DeterministicGalleryBinaryAcquisitionPort();
  port.record(acquireKey(input), {
    state: "FOUND",
    chunks: { [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}) }; } },
    evidence: evidence("timeout", 9),
  });
  const result = await validation.validate(access(), request("timeout", input, {
    limits: { maxByteCount: 1000n, maxProbeBytes: 64, timeoutMs: 5 },
  }), port);
  assert.equal(result.value.state, "FAILED");
  assert.equal(result.value.failureCode, "VALIDATION_TIMEOUT");
});

test("response-loss, restart, and exact replay reuse terminal evidence while changed operation material conflicts", async () => {
  const bytes = png();
  const input = await context("replay", bytes);
  const port = new DeterministicGalleryBinaryAcquisitionPort();
  port.recordBytes(acquireKey(input), [bytes], evidence("replay-acquired", 9));
  const original = request("replay", input);
  const first = await validation.validate(access(), original, port);
  assert.equal(first.value.state, "VALID");
  const restartedClient = new PrismaClient();
  const restartedRepository = new PrismaGalleryBinaryValidationRepository(restartedClient);
  const restarted = new GalleryBinaryValidationService(restartedRepository, () => time(20));
  const replay = await restarted.validate(access(), {
    ...original, validationId: id("replay-new-candidate"), operationId: id("replay-new-operation"),
  }, port);
  assert.equal(replay.replayed, true);
  assert.equal(replay.value.validationId, first.value.validationId);
  assert.equal([...port.calls.values()].reduce((sum, count) => sum + count, 0), 1);
  assert.deepEqual(await restarted.validate(access(), {
    ...original, limits: { maxByteCount: 2000n, maxProbeBytes: 64, timeoutMs: 1000 },
  }, port), { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  await restartedClient.$disconnect();
});

test("concurrent identical callers converge on one immutable validation record", async () => {
  const bytes = png();
  const input = await context("concurrent", bytes);
  const port = new DeterministicGalleryBinaryAcquisitionPort();
  port.recordBytes(acquireKey(input), [bytes.subarray(0, 10), bytes.subarray(10)], evidence("concurrent", 9));
  const firstRequest = request("concurrent", input);
  const secondClient = new PrismaClient();
  try {
    const secondService = new GalleryBinaryValidationService(
      new PrismaGalleryBinaryValidationRepository(secondClient), () => time(20),
    );
    const results = await Promise.all([
      validation.validate(access(), firstRequest, port),
      secondService.validate(access(), {
        ...firstRequest, validationId: id("concurrent-other"), operationId: id("concurrent-other-op"),
      }, port),
    ]);
    assert.equal(results.every((result) => result.ok), true);
    assert.equal(new Set(results.map((result) => result.value.validationId)).size, 1);
    assert.equal(await prisma.galleryBinaryValidation.count({ where: {
      tenantId: tenantA, requestFingerprint: results[0].value.requestFingerprint,
    } }), 1);
    assert.deepEqual(await validationRepository.finalize(
      access(), results[0].value.validationId, {
        state: "INVALID",
        observedChecksum: "sha256:" + "0".repeat(64),
        observedByteCount: BigInt(bytes.length),
        detectedFormat: "PNG",
        resultEvidence: {
          acquisition: evidence("competing-observation", 9),
          validatorVersion: firstRequest.validatorVersion,
          validatedAt: time(20),
          reason: "CHECKSUM_MISMATCH",
        },
        failureCode: "CHECKSUM_MISMATCH",
        completedAt: time(20),
      },
    ), { ok: false, code: "STALE_STATE" });
  } finally {
    await secondClient.$disconnect();
  }
});

test("tenant isolation hides foreign ingestion/evidence and deterministic acquisition keys include tenant", async () => {
  const bytes = png();
  const foreign = await context("tenant-b", bytes, { tenantId: tenantB });
  const foreignRequest = request("tenant-foreign", foreign);
  assert.deepEqual(await validationRepository.register(access(), foreignRequest), {
    ok: false, code: "NOT_FOUND",
  });
  assert.deepEqual(await validationRepository.get(access(), id("foreign-validation")), {
    ok: false, code: "NOT_FOUND",
  });
  const port = new DeterministicGalleryBinaryAcquisitionPort();
  port.recordBytes(acquireKey(foreign), [bytes], evidence("tenant-b-acquired"));
  const missing = await port.acquire({ ...acquireKey(foreign), tenantId: tenantA,
    maxByteCount: 1000n, maxProbeBytes: 64, signal: new AbortController().signal });
  assert.equal(missing.state, "UNCERTAIN");

  const resultB = await validation.validate(access(tenantB), {
    ...foreignRequest, validationId: id("same-validation"), operationId: id("same-operation"),
  }, port);
  assert.equal(resultB.ok, true);
  const local = await context("tenant-a", bytes);
  const localPort = new DeterministicGalleryBinaryAcquisitionPort();
  localPort.recordBytes(acquireKey(local), [bytes], evidence("tenant-a-acquired"));
  const resultA = await validation.validate(access(), request("tenant-a", local, {
    validationId: id("same-validation"), operationId: id("same-operation"),
  }), localPort);
  assert.equal(resultA.ok, true);
  assert.notEqual(resultA.value.tenantId, resultB.value.tenantId);
});

test("database rejects terminal mutation, deletion, request relinking, and direct unverified input", async () => {
  const bytes = png();
  const input = await context("database-guard", bytes);
  const completed = (await validateBytes("database-guard", input, bytes)).result.value;
  const where = { tenantId_id: { tenantId: tenantA, id: completed.validationId } };
  await assert.rejects(prisma.galleryBinaryValidation.update({ where,
    data: { failureCode: "REWRITTEN" } }), /Terminal Gallery binary validation evidence is immutable/);
  await assert.rejects(prisma.galleryBinaryValidation.delete({ where }), /immutable history/);

  const pendingRequest = request("pending-relink", input);
  const pending = await validationRepository.register(access(), pendingRequest);
  assert.equal(pending.ok, true);
  await assert.rejects(prisma.galleryBinaryValidation.update({
    where: { tenantId_id: { tenantId: tenantA, id: pending.value.validationId } },
    data: { ingestionAttemptId: id("different-ingestion"), state: "FAILED", version: 1,
      resultEvidence: { test: true }, failureCode: "FAILED", completedAt: new Date(time(20)),
      updatedAt: new Date(time(20)) },
  }), /request identity is immutable/);

  await assert.rejects(prisma.galleryBinaryValidation.create({ data: {
    tenantId: tenantA, id: id("direct-invalid"), operationId: id("direct-invalid-op"),
    requestFingerprint: "0".repeat(64), ingestionAttemptId: id("missing-ingestion"),
    validatorVersion: "v1", state: "PENDING", version: 0, maxByteCount: 1000n,
    maxProbeBytes: 64, timeoutMs: 1000, provenance: evidence("direct-invalid"),
    createdAt: new Date(time(8)), updatedAt: new Date(time(8)),
  } }), /requires verified storage-linked ingestion/);

  const shapeRequest = request("database-shape", input);
  const shapePending = await validationRepository.register(access(), shapeRequest);
  assert.equal(shapePending.ok, true);
  await assert.rejects(prisma.galleryBinaryValidation.update({
    where: { tenantId_id: { tenantId: tenantA, id: shapePending.value.validationId } },
    data: {
      state: "FAILED", version: 1, resultEvidence: { test: true },
      failureCode: "FAILED", completedAt: new Date(time(20)), updatedAt: new Date(time(20)),
    },
  }), /Invalid Gallery binary validation state transition/);
});

test("identical checksums remain separate across distinct logical asset identities", async () => {
  const bytes = png();
  const left = await context("same-checksum-left", bytes);
  const right = await context("same-checksum-right", bytes);
  const leftResult = (await validateBytes("same-checksum-left", left, bytes)).result;
  const rightResult = (await validateBytes("same-checksum-right", right, bytes)).result;
  assert.equal(leftResult.value.observedChecksum, rightResult.value.observedChecksum);
  assert.notEqual(leftResult.value.ingestionAttemptId, rightResult.value.ingestionAttemptId);
  assert.notEqual(leftResult.value.validationId, rightResult.value.validationId);
  assert.notEqual(left.ingestion.asset.identity.assetId, right.ingestion.asset.identity.assetId);
});
