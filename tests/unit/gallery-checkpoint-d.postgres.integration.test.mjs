import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { GalleryEligibilityService } from "../../lib/gallery/eligibility-service.ts";
import { PrismaGalleryIngestionRepository } from "../../lib/gallery/ingestion.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const ingestion = new PrismaGalleryIngestionRepository(prisma);
const eligibility = new GalleryEligibilityService(gallery);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-d-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-07T20:" + String(minute).padStart(2, "0") + ":00.000Z";
const evidence = (name) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(0),
});
const product = (name) => ({
  catalogProductId: id("product-" + name),
  variantId: id("variant-" + name),
  nationalEditionId: id("edition-ca"),
  productionConfigurationId: id("configuration-" + name),
  productionMethodId: id("method-dtg"),
  productionSurfaceId: id("surface-front"),
});

async function lineage(name, tenantId = tenantA) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const derivativeId = id(name + "-derivative");
  const versionRef = id(name + "-v1");
  await gallery.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) });
  await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"), currentVersion: 0, createdAt: time(1),
  });
  await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version"), createdAt: time(2),
  });
  await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-derivative"), createdAt: time(3),
  });
  return { designId, masterId, derivativeId, versionRef };
}

const registration = (scope, name, options = {}) => {
  const createdAt = options.createdAt ?? time(4);
  return {
    attemptId: id(name + "-attempt"),
    operationId: options.operationId ?? id(name + "-operation"),
    retryOfAttemptId: options.retryOfAttemptId,
    declaredFilename: options.declaredFilename ?? name + ".png",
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
      checksum: options.checksum ?? "sha256:abcdef",
      mimeType: options.mimeType ?? "image/png",
      byteSize: options.byteSize ?? 100n,
      storageReference: options.storageReference ?? id(name + "-opaque"),
      provenance: evidence(name + "-asset"),
      createdAt,
    },
  };
};

const validation = (request, name = "validation") => ({
  storageReference: request.asset.storageReference,
  checksum: request.asset.checksum,
  mimeType: request.asset.mimeType,
  byteSize: request.asset.byteSize,
  validatedAt: time(7),
  evidence: evidence(name),
});

async function processing(request, repository = ingestion, tenantId = tenantA) {
  const registered = await repository.register(access(tenantId), request);
  assert.equal(registered.ok, true);
  const started = await repository.startProcessing(access(tenantId), request.attemptId, 0, time(5));
  assert.equal(started.ok, true);
  assert.equal(started.value.state, "PROCESSING");
  return started.value;
}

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

test("registration is tenant-scoped, deterministic, replayable, and conflict-safe", async () => {
  const scopeA = await lineage("register");
  const request = registration(scopeA, "register");
  const first = await ingestion.register(access(), request);
  assert.equal(first.ok, true);
  assert.equal(first.replayed, false);
  assert.equal(first.value.state, "REGISTERED");
  assert.equal(first.value.version, 0);
  const replay = await ingestion.register(access(), { ...request, createdAt: time(9),
    asset: { ...request.asset, createdAt: time(9) } });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.value.attemptId, request.attemptId);
  assert.equal(replay.value.requestFingerprint, first.value.requestFingerprint);

  const changed = registration(scopeA, "changed", {
    operationId: request.operationId,
    checksum: "sha256:1234",
  });
  assert.deepEqual(await ingestion.register(access(), changed),
    { ok: false, code: "IDEMPOTENCY_CONFLICT" });

  const scopeB = await lineage("register-tenant-b", tenantB);
  const tenantRequest = registration(scopeB, "register-tenant-b", {
    tenantId: tenantB,
    operationId: request.operationId,
  });
  const separate = await ingestion.register(access(tenantB), tenantRequest);
  assert.equal(separate.ok, true);
  assert.equal(separate.value.tenantId, tenantB);
});

test("REGISTERED to PROCESSING to COMPLETED atomically creates exact asset without approval authority", async () => {
  const scope = await lineage("complete");
  const request = registration(scope, "complete");
  await processing(request);
  const completed = await ingestion.complete(access(), request.attemptId, 1, validation(request), time(8));
  assert.equal(completed.ok, true);
  assert.equal(completed.value.state, "COMPLETED");
  assert.equal(completed.value.version, 2);
  assert.equal(completed.value.resultingAssetId, request.asset.identity.assetId);
  assert.deepEqual(completed.value.validation, validation(request));
  assert.deepEqual((await gallery.getAssetLineage(access(), request.asset.identity.assetId)).value.asset,
    request.asset);
  assert.equal(await prisma.galleryRightsAssessment.count({
    where: { tenantId: tenantA, assetId: request.asset.identity.assetId },
  }), 0);
  assert.equal(await prisma.galleryQualification.count({
    where: { tenantId: tenantA, assetId: request.asset.identity.assetId },
  }), 0);
  const decision = await eligibility.evaluate(access(), {
    identity: request.asset.identity,
    product: product("complete"),
  });
  assert.equal(decision.ok, true);
  assert.equal(decision.value.decision.eligible, false);
  assert.ok(decision.value.decision.reasons.includes("RIGHTS_MISSING"));
  assert.ok(decision.value.decision.reasons.includes("QUALIFICATION_MISSING"));
});

test("completion can link an exact existing asset but rejects a conflicting identity", async () => {
  const scope = await lineage("link");
  const request = registration(scope, "link");
  assert.equal((await gallery.registerAsset(access(), request.asset)).ok, true);
  await processing(request);
  const linked = await ingestion.complete(access(), request.attemptId, 1, validation(request), time(8));
  assert.equal(linked.ok, true);
  assert.equal(linked.value.resultingAssetId, request.asset.identity.assetId);
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, id: request.asset.identity.assetId },
  }), 1);

  const conflictRequest = registration(scope, "link-conflict", {
    assetId: request.asset.identity.assetId,
    storageReference: id("other-storage"),
  });
  await processing(conflictRequest);
  assert.deepEqual(await ingestion.complete(
    access(), conflictRequest.attemptId, 1, validation(conflictRequest), time(8),
  ), { ok: false, code: "LINEAGE_INVALID" });
  assert.equal((await ingestion.get(access(), conflictRequest.attemptId)).value.state, "PROCESSING");
});

test("failure is durable, retry preserves the failed original, and cross-tenant retry fails", async () => {
  const scope = await lineage("retry");
  const failedRequest = registration(scope, "retry-failed");
  await processing(failedRequest);
  const failed = await ingestion.fail(
    access(), failedRequest.attemptId, 1, "INTEGRITY_MISMATCH", time(8), validation(failedRequest),
  );
  assert.equal(failed.ok, true);
  assert.equal(failed.value.state, "FAILED");
  assert.equal(failed.value.failureCode, "INTEGRITY_MISMATCH");

  const retryRequest = {
    ...failedRequest,
    attemptId: id("retry-new-attempt"),
    operationId: id("retry-new-operation"),
    retryOfAttemptId: failedRequest.attemptId,
  };
  const retry = await ingestion.register(access(), retryRequest);
  assert.equal(retry.ok, true);
  assert.equal(retry.value.retryOfAttemptId, failedRequest.attemptId);
  assert.notEqual(retry.value.attemptId, failed.value.attemptId);
  assert.equal((await ingestion.get(access(), failedRequest.attemptId)).value.state, "FAILED");
  assert.deepEqual(await ingestion.register(access(tenantB), {
    ...retryRequest,
    attemptId: id("cross-retry-attempt"),
    operationId: id("cross-retry-operation"),
    asset: { ...retryRequest.asset, tenantId: tenantB },
  }), { ok: false, code: "LINEAGE_INVALID" });
});

test("terminal attempts reject reversal and remain immutable historical records", async () => {
  const scope = await lineage("terminal");
  const completeRequest = registration(scope, "terminal-complete");
  await processing(completeRequest);
  await ingestion.complete(access(), completeRequest.attemptId, 1, validation(completeRequest), time(8));
  const fromCompleted = await ingestion.fail(
    access(), completeRequest.attemptId, 2, "INVALID_METADATA", time(9),
  );
  assert.equal(fromCompleted.code, "INVALID_TRANSITION");
  assert.equal(fromCompleted.actualState, "COMPLETED");
  assert.equal((await ingestion.startProcessing(access(), completeRequest.attemptId, 2, time(9))).code,
    "INVALID_TRANSITION");

  const failedRequest = registration(scope, "terminal-failed", { assetId: id("terminal-failed-asset") });
  await processing(failedRequest);
  await ingestion.fail(access(), failedRequest.attemptId, 1, "INVALID_METADATA", time(8));
  assert.equal((await ingestion.complete(
    access(), failedRequest.attemptId, 2, validation(failedRequest), time(9),
  )).code, "INVALID_TRANSITION");
  await assert.rejects(prisma.galleryIngestionAttempt.update({
    where: { tenantId_id: { tenantId: tenantA, id: completeRequest.attemptId } },
    data: { failureCode: "rewritten" },
  }), /Terminal Gallery ingestion attempts are immutable/);
  assert.equal((await ingestion.get(access(), completeRequest.attemptId)).value.state, "COMPLETED");
});

test("invalid validation and injected post-asset failure leave no false completion or asset", async () => {
  const scope = await lineage("rollback");
  const request = registration(scope, "rollback");
  await processing(request);
  const mismatch = { ...validation(request), checksum: "sha256:9999" };
  assert.deepEqual(await ingestion.complete(access(), request.attemptId, 1, mismatch, time(8)),
    { ok: false, code: "INTEGRITY_MISMATCH" });
  assert.equal((await ingestion.get(access(), request.attemptId)).value.state, "PROCESSING");
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, id: request.asset.identity.assetId },
  }), 0);

  const failingClient = prisma.$extends({
    query: { galleryIngestionAttempt: { async updateMany({ args, query }) {
      if (args.data.state === "COMPLETED") {
        await query(args);
        throw new Error("injected finalization failure");
      }
      return query(args);
    } } },
  });
  const result = await new PrismaGalleryIngestionRepository(failingClient)
    .complete(access(), request.attemptId, 1, validation(request), time(8));
  assert.deepEqual(result, { ok: false, code: "PERSISTENCE_FAILURE" });
  assert.equal((await ingestion.get(access(), request.attemptId)).value.state, "PROCESSING");
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, id: request.asset.identity.assetId },
  }), 0);
});

test("same checksum completes as separate logical assets without deduplication", async () => {
  const scope = await lineage("same-checksum");
  const left = registration(scope, "same-checksum-left", { checksum: "sha256:7777" });
  const right = registration(scope, "same-checksum-right", { checksum: "sha256:7777" });
  await processing(left);
  await processing(right);
  assert.equal((await ingestion.complete(access(), left.attemptId, 1, validation(left), time(8))).ok, true);
  assert.equal((await ingestion.complete(access(), right.attemptId, 1, validation(right), time(8))).ok, true);
  assert.notEqual(left.asset.identity.assetId, right.asset.identity.assetId);
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, checksum: "sha256:7777" },
  }), 2);
});

test("tenant isolation covers reads, transitions, completion lineage, and retry", async () => {
  const scope = await lineage("tenant");
  const request = registration(scope, "tenant");
  await processing(request);
  assert.deepEqual(await ingestion.get(access(tenantB), request.attemptId), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await ingestion.startProcessing(access(tenantB), request.attemptId, 1, time(8)),
    { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await ingestion.fail(
    access(tenantB), request.attemptId, 1, "INVALID_METADATA", time(8),
  ), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await ingestion.complete(
    access(tenantB), request.attemptId, 1, validation(request), time(8),
  ), { ok: false, code: "NOT_FOUND" });

  const scopeB = await lineage("tenant-b-lineage", tenantB);
  const bad = registration(scopeB, "tenant-b-bad", {
    tenantId: tenantB,
    assetId: request.asset.identity.assetId,
  });
  bad.asset.identity.designId = scope.designId;
  bad.asset.identity.productionMasterId = scope.masterId;
  bad.asset.identity.productionMasterVersion = scope.versionRef;
  bad.asset.identity.derivativeId = scope.derivativeId;
  const registered = await ingestion.register(access(tenantB), bad);
  assert.equal(registered.ok, true);
  await ingestion.startProcessing(access(tenantB), bad.attemptId, 0, time(5));
  assert.equal((await ingestion.complete(access(tenantB), bad.attemptId, 1, validation(bad), time(8))).code,
    "LINEAGE_INVALID");
});

const raceRepositories = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryIngestionRepository(client.$extends({
    query: { galleryIngestionAttempt: { async updateMany({ args, query }) {
      if ((args.data.state === "COMPLETED" || args.data.state === "FAILED")) {
        if (++arrived === 2) release();
        await gate;
      }
      return query(args);
    } } },
  })));
};

test("competing completion and failure produce one immutable terminal winner", async () => {
  const scope = await lineage("race");
  const request = registration(scope, "race");
  await processing(request);
  const second = new PrismaClient();
  try {
    const [completeWorker, failWorker] = raceRepositories([prisma, second]);
    const results = await Promise.all([
      completeWorker.complete(access(), request.attemptId, 1, validation(request), time(8)),
      failWorker.fail(access(), request.attemptId, 1, "INVALID_METADATA", time(9)),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    const loser = results.find((result) => !result.ok);
    assert.ok(["STALE_STATE", "INVALID_TRANSITION"].includes(loser.code));
    const final = await ingestion.get(access(), request.attemptId);
    assert.equal(final.ok, true);
    assert.ok(["COMPLETED", "FAILED"].includes(final.value.state));
    assert.equal(final.value.version, 2);
    const assetCount = await prisma.galleryAsset.count({
      where: { tenantId: tenantA, id: request.asset.identity.assetId },
    });
    assert.equal(assetCount, final.value.state === "COMPLETED" ? 1 : 0);
  } finally {
    await second.$disconnect();
  }
});