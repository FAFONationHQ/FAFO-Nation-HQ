import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { GalleryEligibilityService } from "../../lib/gallery/eligibility-service.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { galleryQualificationCoverageKey } from "../../lib/gallery/repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaGalleryRepository(prisma);
const service = new GalleryEligibilityService(repository);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-c-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA) => ({
  tenantId,
  authorization: { subjectId: operator, permissions: ["custom-shop.operate"] },
});
const evidence = (name) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: "2026-09-07T18:00:00.000Z",
});
const product = (name = "base") => ({
  catalogProductId: id("product-" + name),
  variantId: id("variant-" + name),
  nationalEditionId: id("edition-ca"),
  productionConfigurationId: id("configuration-" + name),
  productionMethodId: id("method-dtg"),
  productionSurfaceId: id("surface-front"),
});
const time = (minute) => "2026-09-07T18:" + String(minute).padStart(2, "0") + ":00.000Z";

async function createAsset(name, { tenantId = tenantA, checksum = "sha256:abcdef", withDerivative = true } = {}) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const versionRef = id(name + "-v1");
  const derivativeId = withDerivative ? id(name + "-derivative") : undefined;
  const assetId = id(name + "-asset");
  await repository.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) });
  await repository.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"), currentVersion: 0, createdAt: time(1),
  });
  await repository.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version"), createdAt: time(2),
  });
  if (derivativeId) {
    await repository.createDerivative(access(tenantId), {
      tenantId, derivativeId, masterId, masterVersion: 1,
      provenance: evidence(name + "-derivative"), createdAt: time(3),
    });
  }
  const identity = {
    designId,
    nationalEditionId: id("edition-ca"),
    productionMasterId: masterId,
    productionMasterVersion: versionRef,
    derivativeId,
    assetId,
  };
  const asset = {
    tenantId,
    identity,
    masterVersion: 1,
    role: derivativeId ? "METHOD_DERIVATIVE" : "PRODUCTION_MASTER",
    checksum,
    mimeType: "image/png",
    byteSize: 100n,
    storageReference: id(name + "-storage"),
    provenance: evidence(name + "-asset"),
    createdAt: time(4),
  };
  assert.equal((await repository.registerAsset(access(tenantId), asset)).ok, true);
  return { designId, masterId, versionRef, derivativeId, assetId, identity, asset };
}

const rights = (lineage, name, overrides = {}) => {
  const value = {
    tenantId: tenantA,
    identity: structuredClone(lineage.identity),
    contractVersion: "NRDC-RIGHTS-1",
    purpose: "EDITOR_REUSE",
    usageDecision: "ALLOW",
    restrictionCodes: [],
    requiredConsentPurposes: [],
    consent: [],
    provenance: evidence(name + "-rights"), decisionReasons: ["POLICY_DECISION"],
    decisionAuthorityReference: "rights-authority", decisionVersion: 1,
    ...overrides,
  };
  return {
    assessmentId: id(name + "-rights-record"),
    masterId: lineage.masterId,
    masterVersion: 1,
    value,
    createdAt: time(overrides.minute ?? 10),
  };
};
const qualification = (lineage, target, name, overrides = {}) => {
  const value = {
    tenantId: tenantA,
    identity: structuredClone(lineage.identity),
    product: structuredClone(target),
    status: "QUALIFIED",
    provenance: evidence(name + "-qualification"),
    ...overrides,
  };
  delete value.minute;
  return {
    qualificationId: id(name + "-qualification-record"),
    masterId: lineage.masterId,
    masterVersion: 1,
    coverageKey: galleryQualificationCoverageKey(value.identity, value.product),
    value,
    createdAt: time(overrides.minute ?? 11),
  };
};

async function approve(lineage, target, name = "approved") {
  const r = rights(lineage, name);
  const q = qualification(lineage, target, name);
  assert.equal((await repository.recordRights(access(), r)).ok, true);
  assert.equal((await repository.recordQualification(access(), q)).ok, true);
  return { r, q };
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

test("persisted affirmative evidence produces deterministic ELIGIBLE with exact provenance", async () => {
  const lineage = await createAsset("eligible");
  const target = product("eligible");
  const { r, q } = await approve(lineage, target, "eligible");
  const before = {
    asset: await prisma.galleryAsset.findUnique({ where: { tenantId_id: { tenantId: tenantA, id: lineage.assetId } } }),
    version: await prisma.galleryMasterVersion.findUnique({
      where: { tenantId_masterId_version: { tenantId: tenantA, masterId: lineage.masterId, version: 1 } },
    }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA, assetId: lineage.assetId } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA, assetId: lineage.assetId } }),
  };
  const first = await service.evaluate(access(), { identity: lineage.identity, product: target });
  const second = await service.evaluate(access(), { identity: lineage.identity, product: target });
  assert.equal(first.ok, true);
  assert.deepEqual(first, second);
  assert.deepEqual(first.value.decision, { status: "ELIGIBLE", eligible: true, reasons: [] });
  assert.equal(first.value.evidence.rightsAssessmentId, r.assessmentId);
  assert.equal(first.value.evidence.qualificationId, q.qualificationId);
  assert.deepEqual(first.value.evidence.rightsEvidence, r.value.provenance);
  assert.deepEqual(first.value.evidence.qualificationEvidence, q.value.provenance);
  assert.equal(first.value.evidence.masterVersionRef, lineage.versionRef);
  const after = {
    asset: await prisma.galleryAsset.findUnique({ where: { tenantId_id: { tenantId: tenantA, id: lineage.assetId } } }),
    version: await prisma.galleryMasterVersion.findUnique({
      where: { tenantId_masterId_version: { tenantId: tenantA, masterId: lineage.masterId, version: 1 } },
    }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA, assetId: lineage.assetId } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA, assetId: lineage.assetId } }),
  };
  assert.deepEqual(after, before);
});

test("missing, denied, and revoked rights fail closed", async () => {
  const missing = await createAsset("missing-rights");
  const target = product("missing-rights");
  await repository.recordQualification(access(), qualification(missing, target, "missing-rights"));
  let result = await service.evaluate(access(), { identity: missing.identity, product: target });
  assert.equal(result.value.decision.eligible, false);
  assert.ok(result.value.decision.reasons.includes("RIGHTS_MISSING"));

  const denied = await createAsset("denied-rights");
  const deniedTarget = product("denied-rights");
  await repository.recordRights(access(), rights(denied, "denied-rights", { usageDecision: "DENY" }));
  await repository.recordQualification(access(), qualification(denied, deniedTarget, "denied-rights"));
  result = await service.evaluate(access(), { identity: denied.identity, product: deniedTarget });
  assert.ok(result.value.decision.reasons.includes("RIGHTS_DENIED"));

  const revoked = await createAsset("revoked-rights");
  const revokedTarget = product("revoked-rights");
  await repository.recordRights(access(), rights(revoked, "revoked-rights", {
    requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"],
    consent: [
      { purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", decidedAt: time(5), policyVersion: "v1" },
      { purpose: "CUSTOM_SHOP_GALLERY", status: "REVOKED", decidedAt: time(6), policyVersion: "v1" },
    ],
  }));
  await repository.recordQualification(access(), qualification(revoked, revokedTarget, "revoked-rights"));
  result = await service.evaluate(access(), { identity: revoked.identity, product: revokedTarget });
  assert.ok(result.value.decision.reasons.includes("CONSENT_MISSING_OR_REVOKED"));
});

for (const [status, reason, expectedStatus] of [
  ["INCOMPATIBLE", "INCOMPATIBLE", "INELIGIBLE"],
  ["REVIEW_REQUIRED", "QUALIFICATION_REVIEW_REQUIRED", "REVIEW_REQUIRED"],
  ["UNKNOWN", "QUALIFICATION_UNKNOWN", "REVIEW_REQUIRED"],
  ["SUPERSEDED", "QUALIFICATION_SUPERSEDED", "INELIGIBLE"],
]) {
  test(status + " persisted qualification fails closed", async () => {
    const lineage = await createAsset("status-" + status.toLowerCase());
    const target = product("status-" + status.toLowerCase());
    await repository.recordRights(access(), rights(lineage, "status-" + status.toLowerCase()));
    await repository.recordQualification(access(), qualification(
      lineage, target, "status-" + status.toLowerCase(), { status },
    ));
    const result = await service.evaluate(access(), { identity: lineage.identity, product: target });
    assert.equal(result.value.decision.eligible, false);
    assert.equal(result.value.decision.status, expectedStatus);
    assert.ok(result.value.decision.reasons.includes(reason));
  });
}

test("missing qualification and every exact production-context mismatch fail closed", async () => {
  const noQualification = await createAsset("missing-qualification");
  const target = product("missing-qualification");
  await repository.recordRights(access(), rights(noQualification, "missing-qualification"));
  let result = await service.evaluate(access(), { identity: noQualification.identity, product: target });
  assert.ok(result.value.decision.reasons.includes("QUALIFICATION_MISSING"));

  for (const [field, replacement, reason] of [
    ["nationalEditionId", id("edition-us"), "NATIONAL_EDITION_MISMATCH"],
    ["catalogProductId", id("other-product"), "PRODUCT_MISMATCH"],
    ["productionMethodId", id("method-embroidery"), "METHOD_MISMATCH"],
    ["productionSurfaceId", id("surface-back"), "SURFACE_MISMATCH"],
    ["variantId", id("other-variant"), "VARIANT_MISMATCH"],
    ["productionConfigurationId", id("other-configuration"), "CONFIGURATION_MISMATCH"],
  ]) {
    const name = "mismatch-" + field;
    const lineage = await createAsset(name);
    const requested = product(name);
    const stored = { ...requested, [field]: replacement };
    await repository.recordRights(access(), rights(lineage, name));
    await repository.recordQualification(access(), qualification(lineage, stored, name));
    result = await service.evaluate(access(), { identity: lineage.identity, product: requested });
    assert.equal(result.value.decision.eligible, false);
    assert.ok(result.value.decision.reasons.includes(reason), JSON.stringify(result.value.decision));
  }
});

test("superseded exact version remains historical and is never replaced by current", async () => {
  const lineage = await createAsset("superseded-version");
  const target = product("superseded-version");
  await approve(lineage, target, "superseded-version");
  const v2 = {
    tenantId: tenantA,
    masterId: lineage.masterId,
    version: 2,
    versionRef: id("superseded-version-v2"),
    lifecycle: "ACTIVE",
    provenance: evidence("superseded-version-v2"),
    createdAt: time(20),
  };
  assert.equal((await repository.supersedeMasterVersion(access(), 1, v2)).ok, true);
  const result = await service.evaluate(access(), { identity: lineage.identity, product: target });
  assert.ok(result.value.decision.reasons.includes("MASTER_SUPERSEDED"));
  assert.equal(result.value.evidence.masterVersion, 1);
  assert.equal(result.value.evidence.masterVersionRef, lineage.versionRef);
  assert.equal((await repository.getCurrentMasterVersion(access(), lineage.masterId)).value.version, 2);
});

test("later versions, same-checksum assets, and derivatives do not inherit evidence", async () => {
  const source = await createAsset("no-transfer-source", { checksum: "sha256:9999", withDerivative: false });
  const target = product("no-transfer");
  await approve(source, target, "no-transfer-source");

  const sameBytes = await createAsset("no-transfer-same-bytes", { checksum: "sha256:9999", withDerivative: false });
  let result = await service.evaluate(access(), { identity: sameBytes.identity, product: target });
  assert.ok(result.value.decision.reasons.includes("RIGHTS_MISSING"));
  assert.ok(result.value.decision.reasons.includes("QUALIFICATION_MISSING"));

  const derivativeAsset = await createAsset("no-transfer-derivative", { checksum: "sha256:9999", withDerivative: true });
  result = await service.evaluate(access(), { identity: derivativeAsset.identity, product: target });
  assert.ok(result.value.decision.reasons.includes("RIGHTS_MISSING"));
  assert.ok(result.value.decision.reasons.includes("QUALIFICATION_MISSING"));

  const v2 = {
    tenantId: tenantA, masterId: source.masterId, version: 2,
    versionRef: id("no-transfer-source-v2"), lifecycle: "ACTIVE",
    provenance: evidence("no-transfer-v2"), createdAt: time(21),
  };
  await repository.supersedeMasterVersion(access(), 1, v2);
  const v2AssetId = id("no-transfer-v2-asset");
  const v2Identity = { ...source.identity, productionMasterVersion: v2.versionRef, assetId: v2AssetId };
  await repository.registerAsset(access(), {
    tenantId: tenantA, identity: v2Identity, masterVersion: 2, role: "PRODUCTION_MASTER",
    checksum: "sha256:9999", mimeType: "image/png", byteSize: 100n,
    storageReference: id("no-transfer-v2-storage"), provenance: evidence("no-transfer-v2-asset"), createdAt: time(22),
  });
  result = await service.evaluate(access(), { identity: v2Identity, product: target });
  assert.ok(result.value.decision.reasons.includes("RIGHTS_MISSING"));
  assert.ok(result.value.decision.reasons.includes("QUALIFICATION_MISSING"));
});

test("assessment history is deterministic, retrievable, append-only, and newest is authoritative", async () => {
  const lineage = await createAsset("history");
  const target = product("history");
  const oldRights = rights(lineage, "history-old", { minute: 10 });
  const newRights = rights(lineage, "history-new", { usageDecision: "DENY", minute: 12 });
  const oldQualification = qualification(lineage, target, "history-old", { minute: 11 });
  const newQualification = qualification(lineage, target, "history-new", { status: "SUPERSEDED", minute: 13 });
  for (const record of [oldRights, newRights]) assert.equal((await repository.recordRights(access(), record)).ok, true);
  for (const record of [oldQualification, newQualification]) {
    assert.equal((await repository.recordQualification(access(), record)).ok, true);
  }
  assert.deepEqual((await repository.getRightsAssessment(access(), oldRights.assessmentId)).value, oldRights);
  assert.deepEqual((await repository.getQualification(access(), oldQualification.qualificationId)).value, oldQualification);
  assert.deepEqual((await repository.listRightsAssessments(access(), lineage.assetId, "EDITOR_REUSE")).value
    .map((item) => item.assessmentId), [newRights.assessmentId, oldRights.assessmentId]);
  assert.deepEqual((await repository.listQualifications(access(), lineage.assetId)).value
    .map((item) => item.qualificationId), [newQualification.qualificationId, oldQualification.qualificationId]);
  const evaluated = await service.evaluate(access(), { identity: lineage.identity, product: target });
  assert.ok(evaluated.value.decision.reasons.includes("RIGHTS_DENIED"));
  assert.ok(evaluated.value.decision.reasons.includes("QUALIFICATION_SUPERSEDED"));
  await assert.rejects(prisma.galleryRightsAssessment.update({
    where: { tenantId_id: { tenantId: tenantA, id: oldRights.assessmentId } },
    data: { decision: "ALLOWED" },
  }), /Gallery assessments are immutable/);
  await assert.rejects(prisma.galleryQualification.delete({
    where: { tenantId_id: { tenantId: tenantA, id: oldQualification.qualificationId } },
  }), /Gallery assessments are immutable/);
});

test("tenant boundaries reject evaluation and cross-tenant evidence attachment without disclosure", async () => {
  const lineage = await createAsset("tenant");
  const target = product("tenant");
  await approve(lineage, target, "tenant");
  assert.deepEqual(await service.evaluate(access(tenantB), { identity: lineage.identity, product: target }),
    { ok: false, code: "NOT_FOUND" });

  const foreignRights = rights(lineage, "tenant-foreign");
  foreignRights.value.tenantId = tenantB;
  assert.deepEqual(await repository.recordRights(access(tenantB), foreignRights),
    { ok: false, code: "INVALID_LINEAGE" });
  const foreignQualification = qualification(lineage, target, "tenant-foreign");
  foreignQualification.value.tenantId = tenantB;
  foreignQualification.coverageKey = galleryQualificationCoverageKey(
    foreignQualification.value.identity,
    foreignQualification.value.product,
  );
  assert.deepEqual(await repository.recordQualification(access(tenantB), foreignQualification),
    { ok: false, code: "INVALID_LINEAGE" });
  assert.equal(await prisma.galleryRightsAssessment.count({
    where: { tenantId: tenantB, id: foreignRights.assessmentId },
  }), 0);
  assert.equal(await prisma.galleryQualification.count({
    where: { tenantId: tenantB, id: foreignQualification.qualificationId },
  }), 0);
});
