import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { GalleryEligibilityService } from "../../lib/gallery/eligibility-service.ts";
import { PrismaGalleryIngestionRepository } from "../../lib/gallery/ingestion.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { galleryQualificationCoverageKey } from "../../lib/gallery/repository.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const ingestion = new PrismaGalleryIngestionRepository(prisma);
const eligibility = new GalleryEligibilityService(gallery);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-e-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const time = (minute) => "2026-09-07T22:" + String(minute).padStart(2, "0") + ":00.000Z";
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

async function createLineage(name, tenantId = tenantA) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const versionRef = id(name + "-v1");
  const derivativeId = id(name + "-derivative");
  assert.equal((await gallery.createDesign(access(tenantId), {
    tenantId, designId, createdAt: time(0),
  })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"),
    currentVersion: 0, createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version"), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-derivative"), createdAt: time(3),
  })).ok, true);
  return { designId, masterId, versionRef, derivativeId, tenantId };
}

const assetRecord = (lineage, name, options = {}) => ({
  tenantId: options.tenantId ?? lineage.tenantId,
  identity: {
    designId: lineage.designId,
    nationalEditionId: id("edition-ca"),
    productionMasterId: lineage.masterId,
    productionMasterVersion: lineage.versionRef,
    derivativeId: lineage.derivativeId,
    assetId: options.assetId ?? id(name + "-asset"),
  },
  masterVersion: 1,
  role: "METHOD_DERIVATIVE",
  checksum: options.checksum ?? "sha256:abcdef",
  mimeType: "image/png",
  byteSize: 64n,
  storageReference: options.storageReference ?? id(name + "-opaque"),
  provenance: evidence(name + "-asset"),
  createdAt: time(4),
});

const registration = (asset, name, options = {}) => ({
  attemptId: options.attemptId ?? id(name + "-attempt"),
  operationId: options.operationId ?? id(name + "-operation"),
  retryOfAttemptId: options.retryOfAttemptId,
  asset,
  declaredFilename: name + ".png",
  createdAt: asset.createdAt,
});

const validation = (request) => ({
  storageReference: request.asset.storageReference,
  checksum: request.asset.checksum,
  mimeType: request.asset.mimeType,
  byteSize: request.asset.byteSize,
  validatedAt: time(7),
  evidence: evidence("validation-" + request.attemptId.slice(-8)),
});

const rights = (asset, name, decision = "ALLOWED", minute = 10) => ({
  assessmentId: id(name + "-rights"),
  masterId: asset.identity.productionMasterId,
  masterVersion: asset.masterVersion,
  value: {
    tenantId: tenantA,
    identity: structuredClone(asset.identity),
    contractVersion: "NRDC-RIGHTS-1",
    purpose: "EDITOR_REUSE",
    usageDecision: decision === "DENIED" ? "DENY" : decision === "REVIEW_REQUIRED" ? "REQUIRE_REVIEW" : "ALLOW",
    restrictionCodes: [],
    requiredConsentPurposes: [],
    consent: [],
    provenance: evidence(name + "-rights"), decisionReasons: ["POLICY_DECISION"],
    decisionAuthorityReference: "rights-authority", decisionVersion: 1,
  },
  createdAt: time(minute),
});

const qualification = (asset, target, name, status = "QUALIFIED", minute = 11) => {
  const value = {
    tenantId: tenantA,
    identity: structuredClone(asset.identity),
    product: structuredClone(target),
    status,
    provenance: evidence(name + "-qualification"),
  };
  return {
    qualificationId: id(name + "-qualification"),
    masterId: asset.identity.productionMasterId,
    masterVersion: asset.masterVersion,
    coverageKey: galleryQualificationCoverageKey(value.identity, value.product),
    value,
    createdAt: time(minute),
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

test("database rejects mutation and deletion of fixed identity and evidence history", async () => {
  const lineage = await createLineage("immutable");
  const asset = assetRecord(lineage, "immutable");
  await gallery.registerAsset(access(), asset);

  await assert.rejects(prisma.galleryDesign.update({
    where: { tenantId_id: { tenantId: tenantA, id: lineage.designId } },
    data: { id: id("rewritten-design") },
  }), /Gallery identity and evidence history are immutable/);
  await assert.rejects(prisma.galleryDerivative.update({
    where: { tenantId_id: { tenantId: tenantA, id: lineage.derivativeId } },
    data: { provenance: { rewritten: true } },
  }), /Gallery identity and evidence history are immutable/);
  await assert.rejects(prisma.galleryAsset.update({
    where: { tenantId_id: { tenantId: tenantA, id: asset.identity.assetId } },
    data: { storageReference: id("rewritten-storage") },
  }), /Gallery identity and evidence history are immutable/);
  await assert.rejects(prisma.galleryAsset.delete({
    where: { tenantId_id: { tenantId: tenantA, id: asset.identity.assetId } },
  }), /Gallery identity and evidence history are immutable/);
  await assert.rejects(prisma.galleryProductionMaster.update({
    where: { tenantId_id: { tenantId: tenantA, id: lineage.masterId } },
    data: { currentVersion: 2 },
  }), /Gallery current version requires immutable history/);
  assert.deepEqual((await gallery.getAssetLineage(access(), asset.identity.assetId)).value.asset, asset);
  assert.equal((await gallery.getCurrentMasterVersion(access(), lineage.masterId)).value.version, 1);
});

test("database composite keys reject mixed valid lineage branches and foreign evidence", async () => {
  const left = await createLineage("mixed-left");
  const right = await createLineage("mixed-right");
  const mixed = assetRecord(left, "mixed");
  mixed.identity.derivativeId = right.derivativeId;
  assert.deepEqual(await gallery.registerAsset(access(), mixed),
    { ok: false, code: "INVALID_LINEAGE" });

  const valid = assetRecord(left, "mixed-valid");
  await gallery.registerAsset(access(), valid);
  await assert.rejects(prisma.galleryRightsAssessment.create({
    data: {
      tenantId: tenantB,
      id: id("foreign-rights"),
      masterId: left.masterId,
      masterVersion: 1,
      assetId: valid.identity.assetId,
      purpose: "EDITOR_REFERENCE",
      decision: "ALLOWED",
      assessment: {},
      provenance: {},
      createdAt: new Date(time(10)),
    },
  }), (error) => error.code === "P2003");
});

test("database rejects illegal ingestion jumps and immutable request rewrites", async () => {
  const lineage = await createLineage("state-guard");
  const asset = assetRecord(lineage, "state-guard");
  const request = registration(asset, "state-guard");
  await ingestion.register(access(), request);
  const where = { tenantId_id: { tenantId: tenantA, id: request.attemptId } };
  await assert.rejects(prisma.galleryIngestionAttempt.update({
    where,
    data: { state: "COMPLETED", version: 1, completedAt: new Date(time(8)), updatedAt: new Date(time(8)) },
  }), /Invalid Gallery ingestion state transition/);
  await assert.rejects(prisma.galleryIngestionAttempt.update({
    where,
    data: { operationId: id("rewritten-operation"), state: "PROCESSING", version: 1,
      startedAt: new Date(time(5)), updatedAt: new Date(time(5)) },
  }), /Gallery ingestion request identity is immutable/);
  assert.equal((await ingestion.get(access(), request.attemptId)).value.state, "REGISTERED");
});

test("retry preserves material request and rejects altered lineage or storage metadata", async () => {
  const lineage = await createLineage("retry");
  const asset = assetRecord(lineage, "retry");
  const request = registration(asset, "retry");
  await ingestion.register(access(), request);
  await ingestion.startProcessing(access(), request.attemptId, 0, time(5));
  await ingestion.fail(access(), request.attemptId, 1, "INVALID_METADATA", time(8));

  const validRetry = {
    ...request,
    attemptId: id("retry-valid-attempt"),
    operationId: id("retry-valid-operation"),
    retryOfAttemptId: request.attemptId,
  };
  assert.equal((await ingestion.register(access(), validRetry)).ok, true);
  for (const [name, changedAsset] of [
    ["lineage", { ...asset, identity: { ...asset.identity, assetId: id("other-asset") } }],
    ["storage", { ...asset, storageReference: id("other-storage") }],
    ["checksum", { ...asset, checksum: "sha256:9999" }],
  ]) {
    const retry = {
      ...validRetry,
      attemptId: id("retry-" + name + "-attempt"),
      operationId: id("retry-" + name + "-operation"),
      asset: changedAsset,
    };
    assert.deepEqual(await ingestion.register(access(), retry),
      { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  }
  assert.equal((await ingestion.get(access(), request.attemptId)).value.state, "FAILED");
});

const registrationRace = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryIngestionRepository(client.$extends({
    query: { galleryIngestionAttempt: { async create({ args, query }) {
      if (++arrived === 2) release();
      await gate;
      return query(args);
    } } },
  })));
};

test("concurrent duplicate registration and restart replay converge on one attempt", async () => {
  const lineage = await createLineage("registration-race");
  const asset = assetRecord(lineage, "registration-race");
  const request = registration(asset, "registration-race");
  const second = new PrismaClient();
  try {
    const [left, right] = registrationRace([prisma, second]);
    const alteredAttempt = { ...request, attemptId: id("registration-race-other-attempt") };
    const results = await Promise.all([
      left.register(access(), request),
      right.register(access(), alteredAttempt),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 2);
    assert.deepEqual(results.map((result) => result.replayed).sort(), [false, true]);
    assert.equal(new Set(results.map((result) => result.value.attemptId)).size, 1);
    assert.equal(await prisma.galleryIngestionAttempt.count({
      where: { tenantId: tenantA, operationId: request.operationId },
    }), 1);

    await ingestion.startProcessing(access(), results[0].value.attemptId, 0, time(5));
    await ingestion.complete(access(), results[0].value.attemptId, 1, validation(request), time(8));
    const restarted = new PrismaGalleryIngestionRepository(second);
    const replay = await restarted.register(access(), alteredAttempt);
    assert.equal(replay.ok, true);
    assert.equal(replay.replayed, true);
    assert.equal(replay.value.state, "COMPLETED");
  } finally {
    await second.$disconnect();
  }
});

test("eligibility immediately reflects rights revoke, qualification supersession, and exact evidence IDs", async () => {
  const lineage = await createLineage("staleness");
  const asset = assetRecord(lineage, "staleness");
  const target = product("staleness");
  await gallery.registerAsset(access(), asset);
  const grant = rights(asset, "staleness-grant", "ALLOWED", 10);
  const qualified = qualification(asset, target, "staleness-qualified", "QUALIFIED", 11);
  await gallery.recordRights(access(), grant);
  await gallery.recordQualification(access(), qualified);
  const allowed = await eligibility.evaluate(access(), { identity: asset.identity, product: target });
  assert.equal(allowed.value.decision.eligible, true);
  assert.equal(allowed.value.evidence.rightsAssessmentId, grant.assessmentId);
  assert.equal(allowed.value.evidence.qualificationId, qualified.qualificationId);

  const revoke = rights(asset, "staleness-revoke", "DENIED", 12);
  await gallery.recordRights(access(), revoke);
  const denied = await eligibility.evaluate(access(), { identity: asset.identity, product: target });
  assert.equal(denied.value.decision.eligible, false);
  assert.ok(denied.value.decision.reasons.includes("RIGHTS_DENIED"));
  assert.equal(denied.value.evidence.rightsAssessmentId, revoke.assessmentId);

  const superseded = qualification(asset, target, "staleness-superseded", "SUPERSEDED", 13);
  await gallery.recordQualification(access(), superseded);
  const stale = await eligibility.evaluate(access(), { identity: asset.identity, product: target });
  assert.ok(stale.value.decision.reasons.includes("QUALIFICATION_SUPERSEDED"));
  assert.equal(stale.value.evidence.qualificationId, superseded.qualificationId);
  assert.deepEqual((await gallery.getRightsAssessment(access(), grant.assessmentId)).value, grant);
  assert.deepEqual((await gallery.getQualification(access(), qualified.qualificationId)).value, qualified);
});

test("same checksum, National Edition, and provider-neutrality boundaries remain independent", async () => {
  const ca = await createLineage("neutral-ca");
  const other = await createLineage("neutral-other");
  const caAsset = assetRecord(ca, "neutral-ca", { checksum: "sha256:5555" });
  const otherAsset = assetRecord(other, "neutral-other", { checksum: "sha256:5555" });
  await gallery.registerAsset(access(), caAsset);
  await gallery.registerAsset(access(), otherAsset);
  const target = product("neutral");
  await gallery.recordRights(access(), rights(caAsset, "neutral-ca"));
  await gallery.recordQualification(access(), qualification(caAsset, target, "neutral-ca"));
  assert.equal((await eligibility.evaluate(access(), {
    identity: caAsset.identity, product: target,
  })).value.decision.eligible, true);
  const unapproved = await eligibility.evaluate(access(), {
    identity: otherAsset.identity, product: target,
  });
  assert.ok(unapproved.value.decision.reasons.includes("RIGHTS_MISSING"));
  assert.ok(unapproved.value.decision.reasons.includes("QUALIFICATION_MISSING"));

  const commerceContaminated = await eligibility.evaluate(access(), {
    identity: caAsset.identity,
    product: { ...target, currency: "CAD", commerceRegion: "CA" },
  });
  assert.ok(commerceContaminated.value.decision.reasons.includes("PROHIBITED_COMMERCE_CONTEXT"));

  const source = await readFile("lib/gallery/ingestion.ts", "utf8");
  const schema = await readFile("prisma/schema.prisma", "utf8");
  for (const text of [source, schema]) {
    assert.doesNotMatch(text, /amazon|\bs3\b|cloudflare|\br2\b|vercel blob|printify|bucket|cdn url/i);
  }
});
