import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  galleryIngestionRequestFingerprint,
  PrismaGalleryIngestionRepository,
} from "../../lib/gallery/ingestion.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import {
  DeterministicServerGalleryStorageAdapter,
  GalleryStorageExecutionService,
} from "../../lib/gallery/server-storage-adapter.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const storage = new PrismaGalleryStorageRepository(prisma);
const ingestion = new PrismaGalleryIngestionRepository(prisma);
const bridge = new PrismaGalleryStorageIngestionBridge(prisma);
const execution = new GalleryStorageExecutionService(storage);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-storage-shift2-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-07T23:" + String(minute).padStart(2, "0") + ":00.000Z";
const evidence = (name, minute = 0) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(minute),
});
const incident = (name, minute = 5) => ({
  code: name.toUpperCase().replaceAll("-", "_"),
  evidence: evidence(name, minute),
});

async function lineage(name, tenantId = tenantA) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const derivativeId = id(name + "-derivative");
  const versionRef = id(name + "-v1");
  await gallery.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) });
  await gallery.createMaster(access(tenantId), {
    tenantId,
    masterId,
    designId,
    nationalEditionId: id("edition-ca"),
    currentVersion: 0,
    createdAt: time(1),
  });
  await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId,
    masterId,
    version: 1,
    versionRef,
    lifecycle: "ACTIVE",
    provenance: evidence(name + "-version"),
    createdAt: time(2),
  });
  await gallery.createDerivative(access(tenantId), {
    tenantId,
    derivativeId,
    masterId,
    masterVersion: 1,
    provenance: evidence(name + "-derivative"),
    createdAt: time(3),
  });
  return { designId, masterId, derivativeId, versionRef };
}

const storageRegistration = (name, options = {}) => ({
  storageOperationId: options.storageOperationId ?? id(name + "-storage"),
  operationId: options.operationId ?? id(name + "-storage-operation"),
  adapterKey: options.adapterKey ?? "deterministic-server-reference",
  expected: { checksum: "sha256:abcdef", mimeType: "image/png", byteSize: 100n },
  declaredFilename: name + ".png",
  provenance: evidence(name + "-storage-request"),
  createdAt: time(4),
});

const receipt = (name) => ({
  storageReference: id(name + "-opaque"),
  storageReceipt: id(name + "-receipt"),
  checksum: "sha256:abcdef",
  mimeType: "image/png",
  byteSize: 100n,
  verifiedAt: time(8),
  evidence: evidence(name + "-verified", 8),
});

async function storageInState(name, state = "VERIFIED", tenantId = tenantA, options = {}) {
  const registration = storageRegistration(name, options);
  const created = await storage.register(access(tenantId), registration);
  assert.equal(created.ok, true);
  const verifiedReceipt = receipt(name);
  if (state === "PENDING") return { registration, receipt: verifiedReceipt, operation: created.value };
  if (state === "VERIFIED") {
    const result = await storage.verify(
      access(tenantId), registration.storageOperationId, 0, verifiedReceipt,
    );
    assert.equal(result.ok, true);
    return { registration, receipt: verifiedReceipt, operation: result.value };
  }
  if (state === "FAILED") {
    const result = await storage.fail(
      access(tenantId), registration.storageOperationId, 0, incident(name + "-failed"), time(5),
    );
    assert.equal(result.ok, true);
    return { registration, receipt: verifiedReceipt, operation: result.value };
  }
  const uncertain = await storage.markUncertain(
    access(tenantId), registration.storageOperationId, 0, incident(name + "-uncertain"), time(5),
  );
  assert.equal(uncertain.ok, true);
  if (state === "UNCERTAIN") return { registration, receipt: verifiedReceipt, operation: uncertain.value };
  const orphaned = await storage.markOrphaned(
    access(tenantId),
    registration.storageOperationId,
    1,
    { storageReference: verifiedReceipt.storageReference, storageReceipt: verifiedReceipt.storageReceipt },
    evidence(name + "-orphan", 6),
    time(6),
  );
  assert.equal(orphaned.ok, true);
  if (state === "ORPHANED") return { registration, receipt: verifiedReceipt, operation: orphaned.value };
  const cleanup = await storage.requestCleanup(
    access(tenantId), registration.storageOperationId, 2, evidence(name + "-cleanup", 7), time(7),
  );
  assert.equal(cleanup.ok, true);
  return { registration, receipt: verifiedReceipt, operation: cleanup.value };
}

const ingestionRegistration = (scope, name, stored, options = {}) => {
  const createdAt = options.createdAt ?? time(9);
  return {
    attemptId: options.attemptId ?? id(name + "-attempt"),
    operationId: options.operationId ?? id(name + "-ingestion-operation"),
    declaredFilename: stored.registration.declaredFilename,
    createdAt,
    asset: {
      tenantId: options.tenantId ?? tenantA,
      identity: {
        designId: scope.designId,
        nationalEditionId: id("edition-ca"),
        productionMasterId: scope.masterId,
        productionMasterVersion: scope.versionRef,
        derivativeId: scope.derivativeId,
        assetId: options.assetId ?? id(name + "-asset"),
      },
      masterVersion: 1,
      role: "METHOD_DERIVATIVE",
      checksum: options.checksum ?? stored.receipt.checksum,
      mimeType: stored.receipt.mimeType,
      byteSize: stored.receipt.byteSize,
      storageReference: options.storageReference ?? stored.receipt.storageReference,
      provenance: evidence(name + "-ingestion"),
      createdAt,
    },
  };
};

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe(
    "SELECT current_database() AS database, current_user AS user",
  );
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("server adapter success remains pending until separately observed verification and exact replay does not store twice", async () => {
  const registration = storageRegistration("adapter-success");
  const adapter = new DeterministicServerGalleryStorageAdapter(registration.adapterKey);
  const adapterKey = {
    tenantId: tenantA,
    adapterKey: registration.adapterKey,
    operationId: registration.operationId,
  };
  adapter.recordStore(adapterKey, {
    state: "STORED_PENDING_VERIFICATION",
    storageReference: id("adapter-success-opaque"),
    storageReceipt: id("adapter-success-receipt"),
  });
  adapter.recordObservation(adapterKey, { state: "VERIFIED", receipt: receipt("adapter-success") });
  const initiated = await execution.initiate(access(), registration, new Uint8Array([1, 2]), adapter);
  assert.equal(initiated.ok, true);
  assert.equal(initiated.value.state, "PENDING");
  assert.equal(initiated.value.storageReference, undefined);
  const replay = await execution.initiate(
    access(), { ...registration, storageOperationId: id("adapter-replay-candidate") },
    new Uint8Array([1, 2]), adapter,
  );
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal([...adapter.storeCalls.values()].reduce((sum, count) => sum + count, 0), 1);
  const verified = await execution.resolve(access(), registration.storageOperationId, adapter);
  assert.equal(verified.ok, true);
  assert.equal(verified.value.state, "VERIFIED");
});

test("reference adapter preserves uncertainty, failure, object-exists-without-verification, tenant scope, and cleanup outcomes", async () => {
  const uncertainRegistration = storageRegistration("adapter-uncertain");
  const adapter = new DeterministicServerGalleryStorageAdapter(uncertainRegistration.adapterKey);
  const uncertainKey = { tenantId: tenantA, adapterKey: adapter.adapterKey,
    operationId: uncertainRegistration.operationId };
  adapter.recordStore(uncertainKey, { state: "UNCERTAIN", incident: incident("adapter-uncertain") });
  const uncertain = await execution.initiate(
    access(), uncertainRegistration, new Uint8Array([1]), adapter,
  );
  assert.equal(uncertain.ok, true);
  assert.equal(uncertain.value.state, "UNCERTAIN");
  adapter.recordObservation(uncertainKey, {
    state: "EXISTS_UNVERIFIED",
    storageReference: id("exists-opaque"),
    storageReceipt: id("exists-receipt"),
    evidence: evidence("exists"),
  });
  assert.equal((await execution.resolve(
    access(), uncertainRegistration.storageOperationId, adapter,
  )).value.state, "UNCERTAIN");

  const failedRegistration = storageRegistration("adapter-failed");
  const failedKey = { tenantId: tenantA, adapterKey: adapter.adapterKey,
    operationId: failedRegistration.operationId };
  adapter.recordStore(failedKey, { state: "FAILED", incident: incident("adapter-failed") });
  assert.equal((await execution.initiate(
    access(), failedRegistration, new Uint8Array([1]), adapter,
  )).value.state, "FAILED");

  const cleanupStored = await storageInState("adapter-cleanup", "CLEANUP_PENDING");
  const cleanupKey = { tenantId: tenantA, adapterKey: adapter.adapterKey,
    operationId: cleanupStored.registration.operationId };
  adapter.recordCleanup(cleanupKey, { state: "CLEANED", evidence: evidence("cleaned") });
  assert.equal((await execution.cleanup(
    access(), cleanupStored.registration.storageOperationId, adapter,
  )).value.state, "CLEANED");
  assert.equal((await storage.get(
    access(), cleanupStored.registration.storageOperationId,
  )).value.state, "CLEANUP_PENDING");
  assert.equal((await adapter.observe({ ...uncertainKey, tenantId: tenantB })).state, "UNCERTAIN");
});

test("VERIFIED storage bridges once to REGISTERED D without creating asset, rights, qualification, or eligibility truth", async () => {
  const stored = await storageInState("bridge-success");
  const scope = await lineage("bridge-success");
  const request = ingestionRegistration(scope, "bridge-success", stored);
  const result = await bridge.bridge(access(), {
    storageOperationId: stored.registration.storageOperationId,
    ingestion: request,
  });
  assert.equal(result.ok, true);
  assert.equal(result.replayed, false);
  assert.equal(result.value.state, "REGISTERED");
  assert.equal(result.value.storageOperationId, stored.registration.storageOperationId);
  assert.equal(await prisma.galleryAsset.count({ where: { tenantId: tenantA,
    id: request.asset.identity.assetId } }), 0);
  assert.equal(await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA,
    assetId: request.asset.identity.assetId } }), 0);
  assert.equal(await prisma.galleryQualification.count({ where: { tenantId: tenantA,
    assetId: request.asset.identity.assetId } }), 0);

  const started = await ingestion.startProcessing(access(), request.attemptId, 0, time(10));
  assert.equal(started.ok, true);
  const completed = await ingestion.complete(access(), request.attemptId, 1, {
    storageReference: stored.receipt.storageReference,
    checksum: stored.receipt.checksum,
    mimeType: stored.receipt.mimeType,
    byteSize: stored.receipt.byteSize,
    validatedAt: time(11),
    evidence: evidence("d-validation", 11),
  }, time(12));
  assert.equal(completed.ok, true);
  assert.equal(completed.value.state, "COMPLETED");
  assert.equal(await prisma.galleryAsset.count({ where: { tenantId: tenantA,
    id: request.asset.identity.assetId } }), 1);
  assert.equal(await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA,
    assetId: request.asset.identity.assetId } }), 0);
  assert.equal(await prisma.galleryQualification.count({ where: { tenantId: tenantA,
    assetId: request.asset.identity.assetId } }), 0);
});

test("bridge fails closed for every non-VERIFIED state and an opaque reference cannot spoof authority", async () => {
  const scope = await lineage("blocked-states");
  for (const state of ["PENDING", "UNCERTAIN", "FAILED", "ORPHANED", "CLEANUP_PENDING"]) {
    const name = "blocked-" + state.toLowerCase();
    const stored = await storageInState(name, state);
    const result = await bridge.bridge(access(), {
      storageOperationId: stored.registration.storageOperationId,
      ingestion: ingestionRegistration(scope, name, stored),
    });
    assert.deepEqual(result, { ok: false, code: "STORAGE_NOT_VERIFIED", storageState: state });
  }
  const verified = await storageInState("mismatched-reference");
  const spoofed = ingestionRegistration(scope, "mismatched-reference", verified, {
    storageReference: id("caller-asserted-opaque"),
  });
  assert.deepEqual(await bridge.bridge(access(), {
    storageOperationId: verified.registration.storageOperationId,
    ingestion: spoofed,
  }), { ok: false, code: "STORAGE_RECEIPT_MISMATCH" });
});

test("response-loss replay and process-restart replay return the same attempt while altered material conflicts", async () => {
  const stored = await storageInState("replay");
  const scope = await lineage("replay");
  const request = ingestionRegistration(scope, "replay", stored);
  const first = await bridge.bridge(access(), {
    storageOperationId: stored.registration.storageOperationId,
    ingestion: request,
  });
  assert.equal(first.ok, true);
  const restartedClient = new PrismaClient();
  const restarted = new PrismaGalleryStorageIngestionBridge(restartedClient);
  const replay = await restarted.bridge(access(), {
    storageOperationId: stored.registration.storageOperationId,
    ingestion: { ...request, attemptId: id("replay-new-candidate"),
      operationId: id("replay-new-operation") },
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.value.attemptId, first.value.attemptId);
  assert.deepEqual(await restarted.bridge(access(), {
    storageOperationId: stored.registration.storageOperationId,
    ingestion: { ...request, asset: { ...request.asset, identity: {
      ...request.asset.identity, assetId: id("replay-altered-asset") } } },
  }), { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  await restartedClient.$disconnect();
});

test("concurrent identical bridge callers create one attempt and a competing caller cannot create another", async () => {
  const stored = await storageInState("concurrent");
  const scope = await lineage("concurrent");
  const request = ingestionRegistration(scope, "concurrent", stored);
  const secondClient = new PrismaClient();
  try {
    const secondBridge = new PrismaGalleryStorageIngestionBridge(secondClient);
    const results = await Promise.all([
      bridge.bridge(access(), { storageOperationId: stored.registration.storageOperationId,
        ingestion: request }),
      secondBridge.bridge(access(), { storageOperationId: stored.registration.storageOperationId,
        ingestion: { ...request, attemptId: id("concurrent-other-candidate") } }),
    ]);
    assert.equal(results.every((result) => result.ok), true);
    assert.equal(new Set(results.map((result) => result.value.attemptId)).size, 1);
    assert.equal(await prisma.galleryIngestionAttempt.count({ where: {
      tenantId: tenantA, storageOperationId: stored.registration.storageOperationId,
    } }), 1);
    assert.deepEqual(await secondBridge.bridge(access(), {
      storageOperationId: stored.registration.storageOperationId,
      ingestion: { ...request, asset: { ...request.asset, checksum: "sha256:9999" } },
    }), { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  } finally {
    await secondClient.$disconnect();
  }
});

test("tenant isolation returns safe absence and permits identical IDs independently within each tenant", async () => {
  const sharedStorageId = id("shared-storage-id");
  const sharedOperationId = id("shared-storage-operation");
  const storedB = await storageInState("tenant-b", "VERIFIED", tenantB, {
    storageOperationId: sharedStorageId, operationId: sharedOperationId,
  });
  const scopeA = await lineage("tenant-safe-a");
  const foreignRequest = ingestionRegistration(scopeA, "tenant-safe-a", storedB);
  assert.deepEqual(await bridge.bridge(access(), {
    storageOperationId: sharedStorageId,
    ingestion: foreignRequest,
  }), { ok: false, code: "NOT_FOUND" });

  const storedA = await storageInState("tenant-a", "VERIFIED", tenantA, {
    storageOperationId: sharedStorageId, operationId: sharedOperationId,
  });
  const bridgedA = await bridge.bridge(access(), {
    storageOperationId: sharedStorageId,
    ingestion: ingestionRegistration(scopeA, "tenant-a", storedA),
  });
  assert.equal(bridgedA.ok, true);
  const scopeB = await lineage("tenant-safe-b", tenantB);
  const bridgedB = await bridge.bridge(access(tenantB), {
    storageOperationId: sharedStorageId,
    ingestion: ingestionRegistration(scopeB, "tenant-b", storedB, { tenantId: tenantB }),
  });
  assert.equal(bridgedB.ok, true);
  assert.notEqual(bridgedA.value.tenantId, bridgedB.value.tenantId);
});

test("database transaction rollback leaves no partial bridge truth", async () => {
  const stored = await storageInState("rollback");
  const scope = await lineage("rollback");
  const request = ingestionRegistration(scope, "rollback", stored);
  const rollbackClient = prisma.$extends({
    query: { galleryIngestionAttempt: { async create({ args, query }) {
      await query(args);
      throw new Error("injected-after-create");
    } } },
  });
  const rollbackBridge = new PrismaGalleryStorageIngestionBridge(rollbackClient);
  assert.deepEqual(await rollbackBridge.bridge(access(), {
    storageOperationId: stored.registration.storageOperationId,
    ingestion: request,
  }), { ok: false, code: "PERSISTENCE_FAILURE" });
  assert.equal(await prisma.galleryIngestionAttempt.count({ where: {
    tenantId: tenantA, storageOperationId: stored.registration.storageOperationId,
  } }), 0);
});

test("database rejects unverified links, duplicate links, cross-tenant links, and provenance relinking", async () => {
  const pending = await storageInState("db-pending", "PENDING");
  const verified = await storageInState("db-verified");
  const replacement = await storageInState("db-replacement");
  const scope = await lineage("db-guard");
  const request = ingestionRegistration(scope, "db-guard", verified);
  const bridged = await bridge.bridge(access(), {
    storageOperationId: verified.registration.storageOperationId,
    ingestion: request,
  });
  assert.equal(bridged.ok, true);
  await assert.rejects(prisma.galleryIngestionAttempt.update({
    where: { tenantId_id: { tenantId: tenantA, id: request.attemptId } },
    data: { storageOperationId: replacement.registration.storageOperationId },
  }), /immutable/);

  const direct = ingestionRegistration(scope, "db-direct", pending);
  const directData = {
    tenantId: tenantA, id: direct.attemptId, operationId: direct.operationId,
    requestFingerprint: id("fingerprint"), storageOperationId: pending.registration.storageOperationId,
    state: "REGISTERED", version: 0, designId: direct.asset.identity.designId,
    nationalEditionId: direct.asset.identity.nationalEditionId,
    masterId: direct.asset.identity.productionMasterId, masterVersion: direct.asset.masterVersion,
    masterVersionRef: direct.asset.identity.productionMasterVersion,
    derivativeId: direct.asset.identity.derivativeId, assetId: direct.asset.identity.assetId,
    role: direct.asset.role, checksum: direct.asset.checksum, mimeType: direct.asset.mimeType,
    byteSize: direct.asset.byteSize, storageReference: direct.asset.storageReference,
    declaredFilename: direct.declaredFilename, provenance: direct.asset.provenance,
    createdAt: new Date(direct.createdAt), updatedAt: new Date(direct.createdAt),
  };
  await assert.rejects(prisma.galleryIngestionAttempt.create({ data: directData }),
    /requires matching verified storage truth/);
  await assert.rejects(prisma.galleryIngestionAttempt.create({ data: {
    ...directData, id: id("db-cross-attempt"), operationId: id("db-cross-operation"),
    storageOperationId: verified.registration.storageOperationId, tenantId: tenantB,
  } }));
  const linkedRow = await prisma.galleryIngestionAttempt.findUniqueOrThrow({
    where: { tenantId_id: { tenantId: tenantA, id: request.attemptId } },
  });
  await assert.rejects(prisma.galleryIngestionAttempt.create({ data: {
    ...linkedRow,
    id: id("db-duplicate-attempt"),
    operationId: id("db-duplicate-operation"),
  } }), /Unique constraint failed/);
});

test("adapter and bridge introduce no network, provider, transformation, or premature Gallery authority dependency", async () => {
  const ownTenants = { tenantId: { in: [tenantA, tenantB] } };
  assert.equal(await prisma.galleryDerivative.count({ where: ownTenants }) > 0, true);
  const source = await import("node:fs/promises");
  const files = await Promise.all([
    source.readFile(new URL("../../lib/gallery/server-storage-adapter.ts", import.meta.url), "utf8"),
    source.readFile(new URL("../../lib/gallery/storage-ingestion-bridge.ts", import.meta.url), "utf8"),
  ]);
  assert.equal(/fetch\(|https?:|aws|amazon|azure|google|cloudflare|vercel|printify|sharp|exif/i
    .test(files.join("\n")), false);
});

test("unbridged D registration retains its pre-Shift-2 replay fingerprint", async () => {
  const stored = await storageInState("legacy-fingerprint");
  const scope = await lineage("legacy-fingerprint");
  const request = ingestionRegistration(scope, "legacy-fingerprint", stored);
  const asset = request.asset;
  const legacyMaterial = {
    tenantId: asset.tenantId,
    retryOfAttemptId: null,
    identity: asset.identity,
    role: asset.role,
    masterVersion: asset.masterVersion,
    checksum: asset.checksum,
    mimeType: asset.mimeType,
    byteSize: asset.byteSize.toString(),
    storageReference: asset.storageReference,
    declaredFilename: request.declaredFilename,
    evidenceReference: asset.provenance.evidenceReference,
    authorityReference: asset.provenance.authorityReference,
  };
  const legacy = createHash("sha256").update(JSON.stringify(legacyMaterial)).digest("hex");
  assert.equal(galleryIngestionRequestFingerprint(request), legacy);
  assert.notEqual(
    galleryIngestionRequestFingerprint(request, stored.registration.storageOperationId),
    legacy,
  );
});
