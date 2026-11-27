import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  DeterministicGalleryStoragePort,
  PrismaGalleryStorageRepository,
} from "../../lib/gallery/storage.ts";

const prisma = new PrismaClient();
const storage = new PrismaGalleryStorageRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-storage-" + process.pid + "-" + Date.now();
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
const registration = (name, options = {}) => ({
  storageOperationId: options.storageOperationId ?? id(name + "-storage"),
  operationId: options.operationId ?? id(name + "-operation"),
  retryOfStorageOperationId: options.retryOfStorageOperationId,
  adapterKey: options.adapterKey ?? "deterministic-test",
  expected: options.expected ?? {
    checksum: "sha256:abcdef",
    mimeType: "image/png",
    byteSize: 100n,
  },
  declaredFilename: options.declaredFilename ?? name + ".png",
  provenance: options.provenance ?? evidence(name + "-request"),
  createdAt: options.createdAt ?? time(1),
});
const receipt = (name, options = {}) => ({
  storageReference: options.storageReference ?? id(name + "-opaque"),
  storageReceipt: options.storageReceipt ?? id(name + "-receipt"),
  checksum: options.checksum ?? "sha256:abcdef",
  mimeType: options.mimeType ?? "image/png",
  byteSize: options.byteSize ?? 100n,
  verifiedAt: options.verifiedAt ?? time(8),
  evidence: options.evidence ?? evidence(name + "-verified", 8),
});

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

test("registration is tenant-scoped, durable, replayable, and has no Gallery authority side effects", async () => {
  const ownTenants = { tenantId: { in: [tenantA, tenantB] } };
  const before = {
    assets: await prisma.galleryAsset.count({ where: ownTenants }),
    derivatives: await prisma.galleryDerivative.count({ where: ownTenants }),
    rights: await prisma.galleryRightsAssessment.count({ where: ownTenants }),
    qualifications: await prisma.galleryQualification.count({ where: ownTenants }),
    ingestion: await prisma.galleryIngestionAttempt.count({ where: ownTenants }),
  };
  const request = registration("register");
  const created = await storage.register(access(), request);
  assert.equal(created.ok, true);
  assert.equal(created.replayed, false);
  assert.equal(created.value.state, "PENDING");
  assert.equal(created.value.version, 0);
  assert.equal(created.value.storageReference, undefined);
  assert.deepEqual(await storage.get(access(), request.storageOperationId), {
    ok: true,
    value: created.value,
  });

  const replay = await storage.register(access(), {
    ...request,
    storageOperationId: id("register-replay-candidate"),
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.value.storageOperationId, request.storageOperationId);
  assert.deepEqual(await storage.register(access(), {
    ...request,
    storageOperationId: id("register-conflict"),
    expected: { ...request.expected, byteSize: 101n },
  }), { ok: false, code: "IDEMPOTENCY_CONFLICT" });

  const tenantBRequest = registration("register-tenant-b", {
    storageOperationId: request.storageOperationId,
    operationId: request.operationId,
  });
  const tenantBCreated = await storage.register(access(tenantB), tenantBRequest);
  assert.equal(tenantBCreated.ok, true);
  assert.deepEqual(await storage.get(access(tenantB), request.storageOperationId), {
    ok: true,
    value: tenantBCreated.value,
  });
  assert.equal((await storage.get(access(tenantB), id("missing"))).code, "NOT_FOUND");

  assert.deepEqual({
    assets: await prisma.galleryAsset.count({ where: ownTenants }),
    derivatives: await prisma.galleryDerivative.count({ where: ownTenants }),
    rights: await prisma.galleryRightsAssessment.count({ where: ownTenants }),
    qualifications: await prisma.galleryQualification.count({ where: ownTenants }),
    ingestion: await prisma.galleryIngestionAttempt.count({ where: ownTenants }),
  }, before);
});

test("verified receipt requires exact expected metadata and remains separate from ingestion", async () => {
  const request = registration("verified");
  await storage.register(access(), request);
  assert.deepEqual(await storage.verify(access(), request.storageOperationId, 0, receipt("wrong", {
    byteSize: 101n,
  })), { ok: false, code: "INTEGRITY_MISMATCH" });
  const verified = await storage.verify(access(), request.storageOperationId, 0, receipt("verified"));
  assert.equal(verified.ok, true);
  assert.equal(verified.value.state, "VERIFIED");
  assert.equal(verified.value.version, 1);
  assert.equal(verified.value.storageReference, id("verified-opaque"));
  assert.deepEqual(verified.value.observed, {
    checksum: "sha256:abcdef",
    mimeType: "image/png",
    byteSize: 100n,
  });
  assert.equal(await prisma.galleryIngestionAttempt.count({
    where: { tenantId: tenantA, storageReference: id("verified-opaque") },
  }), 0);
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, storageReference: id("verified-opaque") },
  }), 0);
  assert.equal((await storage.fail(
    access(), request.storageOperationId, 1, incident("late-failure"), time(9),
  )).code, "INVALID_TRANSITION");
});

test("uncertain operations resolve explicitly to verified or failed without losing evidence", async () => {
  const verifyRequest = registration("uncertain-verified");
  await storage.register(access(), verifyRequest);
  const uncertain = await storage.markUncertain(
    access(), verifyRequest.storageOperationId, 0, incident("response-loss"), time(5),
  );
  assert.equal(uncertain.ok, true);
  assert.equal(uncertain.value.state, "UNCERTAIN");
  assert.equal(uncertain.value.storageReference, undefined);
  assert.equal(uncertain.value.uncertainty.code, "RESPONSE_LOSS");
  const verified = await storage.verify(
    access(), verifyRequest.storageOperationId, 1, receipt("uncertain-verified"),
  );
  assert.equal(verified.ok, true);
  assert.equal(verified.value.state, "VERIFIED");
  assert.equal(verified.value.uncertainty.code, "RESPONSE_LOSS");

  const failRequest = registration("uncertain-failed");
  await storage.register(access(), failRequest);
  await storage.markUncertain(
    access(), failRequest.storageOperationId, 0, incident("provider-timeout"), time(5),
  );
  const failed = await storage.fail(
    access(), failRequest.storageOperationId, 1, incident("object-not-found"), time(7),
  );
  assert.equal(failed.ok, true);
  assert.equal(failed.value.state, "FAILED");
  assert.equal(failed.value.failureCode, "OBJECT_NOT_FOUND");
  assert.equal(failed.value.uncertainty.code, "PROVIDER_TIMEOUT");
});

test("stale version wins before receipt integrity evaluation", async () => {
  const request = registration("stale-before-integrity");
  await storage.register(access(), request);
  await storage.markUncertain(
    access(), request.storageOperationId, 0, incident("state-advanced"), time(5),
  );
  const stale = await storage.verify(access(), request.storageOperationId, 0, receipt("stale", {
    checksum: "sha256:9999",
  }));
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "STALE_VERSION");
  assert.equal(stale.expectedVersion, 0);
  assert.equal(stale.actualVersion, 1);
  assert.equal(stale.actualState, "UNCERTAIN");
});

test("orphan and cleanup-pending truth stay distinct from verification", async () => {
  const request = registration("orphan");
  await storage.register(access(), request);
  assert.equal((await storage.markOrphaned(
    access(),
    request.storageOperationId,
    0,
    { storageReference: id("orphan-object"), storageReceipt: id("orphan-receipt") },
    evidence("orphan"),
    time(6),
  )).code, "INVALID_TRANSITION");
  await storage.markUncertain(
    access(), request.storageOperationId, 0, incident("database-response-loss"), time(5),
  );
  const orphaned = await storage.markOrphaned(
    access(),
    request.storageOperationId,
    1,
    { storageReference: id("orphan-object"), storageReceipt: id("orphan-receipt") },
    evidence("orphan"),
    time(6),
  );
  assert.equal(orphaned.ok, true);
  assert.equal(orphaned.value.state, "ORPHANED");
  assert.equal(orphaned.value.observed, undefined);
  assert.equal(orphaned.value.verificationEvidence, undefined);

  const cleanup = await storage.requestCleanup(
    access(), request.storageOperationId, 2, evidence("cleanup"), time(7),
  );
  assert.equal(cleanup.ok, true);
  assert.equal(cleanup.value.state, "CLEANUP_PENDING");
  assert.equal(cleanup.value.storageReference, id("orphan-object"));
  assert.equal((await storage.verify(
    access(), request.storageOperationId, 3, receipt("orphan"),
  )).code, "INVALID_TRANSITION");
});

test("retry preserves failed material and foreign tenants cannot read or transition operations", async () => {
  const request = registration("retry");
  await storage.register(access(), request);
  await storage.fail(access(), request.storageOperationId, 0, incident("write-failed"), time(5));

  const validRetry = {
    ...request,
    storageOperationId: id("retry-second-storage"),
    operationId: id("retry-second-operation"),
    retryOfStorageOperationId: request.storageOperationId,
    createdAt: time(6),
  };
  const retried = await storage.register(access(), validRetry);
  assert.equal(retried.ok, true);
  assert.equal(retried.value.state, "PENDING");
  assert.deepEqual(await storage.register(access(), {
    ...validRetry,
    storageOperationId: id("retry-changed-storage"),
    operationId: id("retry-changed-operation"),
    expected: { ...validRetry.expected, checksum: "sha256:9999" },
  }), { ok: false, code: "IDEMPOTENCY_CONFLICT" });

  assert.deepEqual(await storage.get(access(tenantB), request.storageOperationId), {
    ok: false,
    code: "NOT_FOUND",
  });
  assert.deepEqual(await storage.markUncertain(
    access(tenantB), request.storageOperationId, 0, incident("foreign"), time(7),
  ), { ok: false, code: "NOT_FOUND" });
});

test("database rejects illegal transitions, request mutation, deletion, and terminal rewriting", async () => {
  const request = registration("database-guard");
  await storage.register(access(), request);
  const where = { tenantId_id: { tenantId: tenantA, id: request.storageOperationId } };

  await assert.rejects(prisma.galleryStorageOperation.update({
    where,
    data: {
      state: "VERIFIED",
      version: 1,
      verifiedAt: new Date(time(8)),
      updatedAt: new Date(time(8)),
    },
  }), /Invalid Gallery storage operation state transition/);
  await assert.rejects(prisma.galleryStorageOperation.update({
    where,
    data: {
      operationId: id("rewritten-operation"),
      state: "UNCERTAIN",
      version: 1,
      uncertaintyEvidence: incident("direct"),
      uncertainAt: new Date(time(5)),
      updatedAt: new Date(time(5)),
    },
  }), /Gallery storage operation request identity is immutable/);
  await assert.rejects(prisma.galleryStorageOperation.update({
    where,
    data: { storageReference: id("reference-alone") },
  }), /Gallery storage operation version must advance exactly once/);
  await assert.rejects(prisma.galleryStorageOperation.delete({ where }),
    /Gallery storage operations are immutable history/);

  await storage.verify(access(), request.storageOperationId, 0, receipt("database-guard"));
  await assert.rejects(prisma.galleryStorageOperation.update({
    where,
    data: {
      state: "FAILED",
      version: 2,
      failureCode: "REWRITE",
      failureEvidence: evidence("rewrite"),
      failedAt: new Date(time(9)),
      updatedAt: new Date(time(9)),
    },
  }), /Terminal Gallery storage operations are immutable/);
});

test("database rejects unrelated evidence smuggled through an otherwise legal transition", async () => {
  const request = registration("database-shape-guard");
  await storage.register(access(), request);
  await assert.rejects(prisma.galleryStorageOperation.update({
    where: {
      tenantId_id: { tenantId: tenantA, id: request.storageOperationId },
    },
    data: {
      state: "UNCERTAIN",
      version: 1,
      uncertaintyEvidence: incident("direct-uncertain"),
      cleanupEvidence: evidence("premature-cleanup"),
      uncertainAt: new Date(time(5)),
      updatedAt: new Date(time(5)),
    },
  }), /Invalid Gallery storage operation state transition/);
});

const createRace = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryStorageRepository(client.$extends({
    query: { galleryStorageOperation: { async create({ args, query }) {
      if (++arrived === 2) release();
      await gate;
      return query(args);
    } } },
  })));
};

const transitionRace = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryStorageRepository(client.$extends({
    query: { galleryStorageOperation: { async updateMany({ args, query }) {
      if (++arrived === 2) release();
      await gate;
      return query(args);
    } } },
  })));
};

test("concurrent creation replays one operation and concurrent CAS has one authoritative winner", async () => {
  const request = registration("race");
  const second = new PrismaClient();
  try {
    const [leftCreate, rightCreate] = createRace([prisma, second]);
    const created = await Promise.all([
      leftCreate.register(access(), request),
      rightCreate.register(access(), {
        ...request,
        storageOperationId: id("race-other-candidate"),
      }),
    ]);
    assert.equal(created.filter((result) => result.ok).length, 2);
    assert.deepEqual(created.map((result) => result.replayed).sort(), [false, true]);
    assert.equal(new Set(created.map((result) => result.value.storageOperationId)).size, 1);
    assert.equal(await prisma.galleryStorageOperation.count({
      where: { tenantId: tenantA, operationId: request.operationId },
    }), 1);

    const [leftTransition, rightTransition] = transitionRace([prisma, second]);
    const transitioned = await Promise.all([
      leftTransition.markUncertain(
        access(), request.storageOperationId, 0, incident("race-left"), time(5),
      ),
      rightTransition.markUncertain(
        access(), request.storageOperationId, 0, incident("race-right"), time(5),
      ),
    ]);
    assert.equal(transitioned.filter((result) => result.ok).length, 1);
    const loser = transitioned.find((result) => !result.ok);
    assert.equal(loser.code, "STALE_VERSION");
    assert.equal(loser.actualVersion, 1);
    assert.equal((await storage.get(access(), request.storageOperationId)).value.state, "UNCERTAIN");
  } finally {
    await second.$disconnect();
  }
});

test("deterministic adapter is tenant-scoped and does not manufacture provider truth", async () => {
  const port = new DeterministicGalleryStoragePort();
  const key = {
    tenantId: tenantA,
    adapterKey: "deterministic-test",
    operationId: id("port-operation"),
  };
  port.record(key, { state: "VERIFIED", receipt: receipt("port") });
  assert.deepEqual(await port.inspect(key), { state: "VERIFIED", receipt: receipt("port") });
  const foreign = await port.inspect({ ...key, tenantId: tenantB });
  assert.equal(foreign.state, "UNCERTAIN");
  assert.equal(foreign.incident.code, "NO_OBSERVATION");
});
