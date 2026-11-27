import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import {
  GalleryPublicationAuthorityService,
  PrismaGalleryPublicationAuthorityRepository,
} from "../../lib/gallery/publication-authority.ts";
import { GalleryRetrievalService } from "../../lib/gallery/retrieval.ts";
import { galleryQualificationCoverageKey } from "../../lib/gallery/repository.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const publication = new GalleryPublicationAuthorityService(
  new PrismaGalleryPublicationAuthorityRepository(prisma),
);
const retrieval = new GalleryRetrievalService(prisma, gallery);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-publication-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const access = (tenantId = tenantA, permissions = ["custom-shop.operate"]) => ({
  tenantId,
  authorization: { subjectId: operator, permissions },
});
const time = (second) => "2026-09-08T12:00:" + String(second).padStart(2, "0") + ".000Z";
const evidence = (name, second = 0) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(second),
});

async function seed(name, tenantId = tenantA, withSecondVersion = false) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const versionRef1 = id(name + "-v1");
  const derivativeId1 = id(name + "-derivative-v1");
  const assetId1 = id(name + "-asset-v1");
  assert.equal((await gallery.createDesign(access(tenantId), {
    tenantId, designId, createdAt: time(0),
  })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"),
    currentVersion: 0, createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef: versionRef1, lifecycle: "ACTIVE",
    provenance: evidence(name + "-v1", 2), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId: derivativeId1, masterId, masterVersion: 1,
    provenance: evidence(name + "-derivative-v1", 3), createdAt: time(3),
  })).ok, true);
  assert.equal((await gallery.registerAsset(access(tenantId), {
    tenantId,
    identity: {
      designId,
      nationalEditionId: id("edition-ca"),
      productionMasterId: masterId,
      productionMasterVersion: versionRef1,
      derivativeId: derivativeId1,
      assetId: assetId1,
    },
    masterVersion: 1,
    role: "PRESENTATION_ASSET",
    checksum: "sha256:abcdef",
    mimeType: "image/png",
    byteSize: 42n,
    storageReference: id(name + "-opaque-storage-v1"),
    provenance: evidence(name + "-asset-v1", 4),
    createdAt: time(4),
  })).ok, true);
  const result = {
    tenantId, designId, masterId,
    v1: { assetId: assetId1, derivativeId: derivativeId1, version: 1, versionRef: versionRef1 },
  };
  if (!withSecondVersion) return result;
  const versionRef2 = id(name + "-v2");
  const derivativeId2 = id(name + "-derivative-v2");
  const assetId2 = id(name + "-asset-v2");
  assert.equal((await gallery.createMasterVersion(access(tenantId), 1, {
    tenantId, masterId, version: 2, versionRef: versionRef2, lifecycle: "ACTIVE",
    provenance: evidence(name + "-v2", 5), createdAt: time(5),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId: derivativeId2, masterId, masterVersion: 2,
    provenance: evidence(name + "-derivative-v2", 6), createdAt: time(6),
  })).ok, true);
  assert.equal((await gallery.registerAsset(access(tenantId), {
    tenantId,
    identity: {
      designId,
      nationalEditionId: id("edition-ca"),
      productionMasterId: masterId,
      productionMasterVersion: versionRef2,
      derivativeId: derivativeId2,
      assetId: assetId2,
    },
    masterVersion: 2,
    role: "PRESENTATION_ASSET",
    checksum: "sha256:fedcba",
    mimeType: "image/png",
    byteSize: 43n,
    storageReference: id(name + "-opaque-storage-v2"),
    provenance: evidence(name + "-asset-v2", 7),
    createdAt: time(7),
  })).ok, true);
  return { ...result, v2: { assetId: assetId2, derivativeId: derivativeId2, version: 2, versionRef: versionRef2 } };
}

const command = (lineage, action, expectedVersion, name, version = lineage.v1) => ({
  authorityId: id(name + "-publication"),
  eventId: id(name + "-" + action.toLowerCase() + "-event"),
  operationId: id(name + "-" + action.toLowerCase() + "-operation"),
  masterId: lineage.masterId,
  masterVersion: version.version,
  assetId: version.assetId,
  expectedVersion,
  action,
  provenance: evidence(name + "-" + action.toLowerCase(), 10 + expectedVersion),
  createdAt: time(10 + expectedVersion),
});

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});
afterAll(async () => { await prisma.$disconnect(); });

test("asset existence and retrieval default to explicit non-public truth", async () => {
  const lineage = await seed("default");
  const direct = await publication.read(access(), lineage.v1.assetId);
  const retrieved = await retrieval.getAssetAuthority(access(), lineage.v1.assetId);
  assert.deepEqual(direct, { ok: true, value: { established: false, state: "NOT_PUBLISHED", history: [] } });
  assert.equal(retrieved.value.publication.state, "NOT_PUBLISHED");
  assert.equal(retrieved.value.authorityBoundaries.publication, "NOT_PUBLISHED_NO_AUTHORITY");
});

test("establishment is durable, exact, and always non-public", async () => {
  const lineage = await seed("establish");
  const result = await publication.decide(access(), command(lineage, "ESTABLISH", 0, "establish"));
  assert.equal(result.ok, true);
  assert.equal(result.value.state, "NOT_PUBLISHED");
  assert.equal(result.value.authority.version, 0);
  assert.equal(result.value.authority.assetId, lineage.v1.assetId);
  assert.deepEqual(result.value.history.map((event) => [event.action, event.previousState, event.resultingState]),
    [["ESTABLISH", undefined, "NOT_PUBLISHED"]]);
});

test("publication requires an explicit second operation", async () => {
  const lineage = await seed("publish");
  const establish = command(lineage, "ESTABLISH", 0, "publish");
  assert.equal((await publication.decide(access(), establish)).value.state, "NOT_PUBLISHED");
  const published = await publication.decide(access(), {
    ...command(lineage, "PUBLISH", 0, "publish"),
    authorityId: establish.authorityId,
  });
  assert.equal(published.ok, true);
  assert.equal(published.value.state, "PUBLISHED");
  assert.equal(published.value.authority.version, 1);
  const retrieved = await retrieval.getAssetAuthority(access(), lineage.v1.assetId);
  assert.equal(retrieved.value.publication.state, "PUBLISHED");
  assert.equal(retrieved.value.authorityBoundaries.publication, "ESTABLISHED_BY_PUBLICATION_AUTHORITY");
});

test("withdrawal is explicit and preserves immutable history", async () => {
  const lineage = await seed("withdraw");
  const establish = command(lineage, "ESTABLISH", 0, "withdraw");
  await publication.decide(access(), establish);
  await publication.decide(access(), { ...command(lineage, "PUBLISH", 0, "withdraw"), authorityId: establish.authorityId });
  const withdrawn = await publication.decide(access(), {
    ...command(lineage, "WITHDRAW", 1, "withdraw"),
    authorityId: establish.authorityId,
  });
  assert.equal(withdrawn.value.state, "WITHDRAWN");
  assert.deepEqual(withdrawn.value.history.map((event) => [event.resultingVersion, event.resultingState]),
    [[0, "NOT_PUBLISHED"], [1, "PUBLISHED"], [2, "WITHDRAWN"]]);
});

test("publishing historical version one never publishes current version two", async () => {
  const lineage = await seed("versions", tenantA, true);
  const establish = command(lineage, "ESTABLISH", 0, "versions", lineage.v1);
  await publication.decide(access(), establish);
  await publication.decide(access(), {
    ...command(lineage, "PUBLISH", 0, "versions", lineage.v1),
    authorityId: establish.authorityId,
  });
  const historical = await retrieval.getAssetAuthority(access(), lineage.v1.assetId);
  const current = await retrieval.getAssetAuthority(access(), lineage.v2.assetId);
  assert.equal(historical.value.lineage.version.lifecycle, "SUPERSEDED");
  assert.equal(historical.value.publication.state, "PUBLISHED");
  assert.equal(current.value.publication.state, "NOT_PUBLISHED");
});

test("wrong tenant, foreign valid IDs, missing assets, malformed IDs, and missing permission fail closed", async () => {
  const local = await seed("tenant-local");
  const foreign = await seed("tenant-foreign", tenantB);
  const request = command(local, "ESTABLISH", 0, "tenant-local");
  assert.equal((await publication.decide(access(tenantB), request)).code, "NOT_FOUND");
  assert.equal((await publication.read(access(), foreign.v1.assetId)).code, "NOT_FOUND");
  assert.equal((await publication.read(access(), id("missing-asset"))).code, "NOT_FOUND");
  assert.equal((await publication.read(access(), "../provider/key")).code, "INVALID_REQUEST");
  assert.equal((await publication.decide(access(tenantA, []), request)).code, "FORBIDDEN");
});

test("forged master or version identity is rejected", async () => {
  const lineage = await seed("forged");
  assert.equal((await publication.decide(access(), {
    ...command(lineage, "ESTABLISH", 0, "forged"),
    masterVersion: 99,
  })).code, "LINEAGE_INVALID");
  assert.equal((await publication.decide(access(), {
    ...command(lineage, "ESTABLISH", 0, "forged-master"),
    masterId: id("other-master"),
  })).code, "LINEAGE_INVALID");
});

test("derivative, storage, rights, qualification, and eligibility truth never auto-publish", async () => {
  const lineage = await seed("separation");
  const identity = {
    designId: lineage.designId,
    nationalEditionId: id("edition-ca"),
    productionMasterId: lineage.masterId,
    productionMasterVersion: lineage.v1.versionRef,
    derivativeId: lineage.v1.derivativeId,
    assetId: lineage.v1.assetId,
  };
  const product = {
    catalogProductId: id("product"), variantId: id("variant"), nationalEditionId: id("edition-ca"),
    productionConfigurationId: id("configuration"), productionMethodId: id("method"),
    productionSurfaceId: id("surface"),
  };
  assert.equal((await gallery.recordRights(access(), {
    assessmentId: id("separation-rights"), masterId: lineage.masterId, masterVersion: 1,
    value: {
      contractVersion: "NRDC-RIGHTS-1", tenantId: tenantA, identity, purpose: "EDITOR_REUSE",
      usageDecision: "ALLOW", restrictionCodes: [], requiredConsentPurposes: [], consent: [],
      provenance: evidence("separation-rights"), decisionReasons: ["POLICY_DECISION"],
      decisionAuthorityReference: "rights-authority", decisionVersion: 1,
    },
    createdAt: time(20),
  })).ok, true);
  assert.equal((await gallery.recordQualification(access(), {
    qualificationId: id("separation-qualification"), masterId: lineage.masterId, masterVersion: 1,
    coverageKey: galleryQualificationCoverageKey(identity, product),
    value: { tenantId: tenantA, identity, product, status: "QUALIFIED", provenance: evidence("separation-qualification") },
    createdAt: time(21),
  })).ok, true);
  const result = await retrieval.getAssetAuthority(access(), lineage.v1.assetId, product);
  assert.equal(result.value.rights.value.usageDecision, "ALLOW");
  assert.equal(result.value.qualification.value.status, "QUALIFIED");
  assert.equal(typeof result.value.eligibility.decision.eligible, "boolean");
  assert.equal(result.value.publication.state, "NOT_PUBLISHED");
});

test("exact operation replay is stable and changed-input replay conflicts", async () => {
  const lineage = await seed("replay");
  const request = command(lineage, "ESTABLISH", 0, "replay");
  const first = await publication.decide(access(), request);
  const replay = await publication.decide(access(), request);
  const conflict = await publication.decide(access(), { ...request, assetId: id("changed-asset") });
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.value, first.value);
  assert.equal(conflict.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(await prisma.galleryPublicationAuthorityEvent.count({
    where: { tenantId: tenantA, operationId: request.operationId },
  }), 1);
});

test("same-base concurrent publication has one winner and no lost history", async () => {
  const lineage = await seed("concurrent");
  const establish = command(lineage, "ESTABLISH", 0, "concurrent");
  await publication.decide(access(), establish);
  const [left, right] = await Promise.all([
    publication.decide(access(), { ...command(lineage, "PUBLISH", 0, "concurrent-left"), authorityId: establish.authorityId }),
    publication.decide(access(), { ...command(lineage, "PUBLISH", 0, "concurrent-right"), authorityId: establish.authorityId }),
  ]);
  assert.equal([left, right].filter((result) => result.ok).length, 1);
  assert.equal([left, right].filter((result) => !result.ok && result.code === "STALE_STATE").length, 1);
  const current = await publication.read(access(), lineage.v1.assetId);
  assert.equal(current.value.state, "PUBLISHED");
  assert.deepEqual(current.value.history.map((event) => event.resultingVersion), [0, 1]);
});

test("stale updates and invalid transitions fail without mutation", async () => {
  const lineage = await seed("stale");
  const establish = command(lineage, "ESTABLISH", 0, "stale");
  await publication.decide(access(), establish);
  assert.equal((await publication.decide(access(), {
    ...command(lineage, "WITHDRAW", 0, "stale-withdraw"),
    authorityId: establish.authorityId,
  })).code, "INVALID_TRANSITION");
  await publication.decide(access(), { ...command(lineage, "PUBLISH", 0, "stale"), authorityId: establish.authorityId });
  assert.equal((await publication.decide(access(), {
    ...command(lineage, "WITHDRAW", 0, "stale-old"),
    authorityId: establish.authorityId,
  })).code, "STALE_STATE");
  assert.equal((await publication.read(access(), lineage.v1.assetId)).value.state, "PUBLISHED");
});

test("publication decisions do not mutate lineage, rights, qualification, or storage truth", async () => {
  const lineage = await seed("observational");
  const before = {
    designs: await prisma.galleryDesign.count({ where: { tenantId: tenantA } }),
    masters: await prisma.galleryProductionMaster.count({ where: { tenantId: tenantA } }),
    versions: await prisma.galleryMasterVersion.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
    storage: await prisma.galleryStorageOperation.count({ where: { tenantId: tenantA } }),
  };
  const establish = command(lineage, "ESTABLISH", 0, "observational");
  await publication.decide(access(), establish);
  await publication.decide(access(), { ...command(lineage, "PUBLISH", 0, "observational"), authorityId: establish.authorityId });
  assert.deepEqual({
    designs: await prisma.galleryDesign.count({ where: { tenantId: tenantA } }),
    masters: await prisma.galleryProductionMaster.count({ where: { tenantId: tenantA } }),
    versions: await prisma.galleryMasterVersion.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
    storage: await prisma.galleryStorageOperation.count({ where: { tenantId: tenantA } }),
  }, before);
});

test("repeated authority and Gallery retrieval reads are deterministic and observational", async () => {
  const lineage = await seed("reads");
  const establish = command(lineage, "ESTABLISH", 0, "reads");
  await publication.decide(access(), establish);
  const before = await prisma.galleryPublicationAuthorityEvent.count({ where: { tenantId: tenantA } });
  assert.deepEqual(await publication.read(access(), lineage.v1.assetId),
    await publication.read(access(), lineage.v1.assetId));
  assert.deepEqual(await retrieval.getAssetAuthority(access(), lineage.v1.assetId),
    await retrieval.getAssetAuthority(access(), lineage.v1.assetId));
  assert.equal(await prisma.galleryPublicationAuthorityEvent.count({ where: { tenantId: tenantA } }), before);
});

test("database guards enforce non-public default and immutable event history", async () => {
  const lineage = await seed("guards");
  await assert.rejects(prisma.galleryPublicationAuthority.create({
    data: {
      tenantId: tenantA, id: id("guards-direct"), masterId: lineage.masterId, masterVersion: 1,
      assetId: lineage.v1.assetId, state: "PUBLISHED", version: 0,
      createdAt: new Date(time(30)), updatedAt: new Date(time(30)),
    },
  }), /must default to NOT_PUBLISHED/);
  const establish = command(lineage, "ESTABLISH", 0, "guards");
  await publication.decide(access(), establish);
  await assert.rejects(prisma.galleryPublicationAuthorityEvent.update({
    where: { tenantId_id: { tenantId: tenantA, id: establish.eventId } },
    data: { resultingState: "PUBLISHED" },
  }), /history is immutable/);
});

test("publication contracts and results remain provider-neutral and contain no delivery surface", async () => {
  const lineage = await seed("neutral");
  const established = await publication.decide(access(), command(lineage, "ESTABLISH", 0, "neutral"));
  const source = await readFile(new URL("../../lib/gallery/publication-authority.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /cloudflare|\br2\b|s3client|@aws-sdk|publicUrl|signedUrl|bucket|objectKey/i);
  const serialized = JSON.stringify(established);
  assert.doesNotMatch(serialized, /storageReference|adapterKey|provider|publicUrl|signedUrl/i);
});
