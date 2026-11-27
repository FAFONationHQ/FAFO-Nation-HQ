import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";

const prisma = new PrismaClient();
const repository = new PrismaGalleryRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-b-" + process.pid + "-" + Date.now();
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
  recordedAt: "2026-09-07T16:00:00.000Z",
});
const design = (name = "design", tenantId = tenantA) => ({
  tenantId,
  designId: id(name),
  createdAt: "2026-09-07T16:00:00.000Z",
});
const master = (designId, name = "master", tenantId = tenantA) => ({
  tenantId,
  masterId: id(name),
  designId,
  nationalEditionId: id("edition-ca"),
  currentVersion: 0,
  createdAt: "2026-09-07T16:00:01.000Z",
});
const version = (masterId, number, name = "version", tenantId = tenantA) => ({
  tenantId,
  masterId,
  version: number,
  versionRef: id(name + "-v" + number),
  lifecycle: "ACTIVE",
  provenance: evidence(name + "-v" + number),
  createdAt: "2026-09-07T16:00:0" + number + ".000Z",
});
const derivative = (masterId, masterVersion, name = "derivative", tenantId = tenantA) => ({
  tenantId,
  derivativeId: id(name),
  masterId,
  masterVersion,
  provenance: evidence(name),
  createdAt: "2026-09-07T16:01:00.000Z",
});
const asset = (lineage, assetId, checksum = "sha256:abcdef", tenantId = tenantA) => ({
  tenantId,
  identity: {
    designId: lineage.designId,
    nationalEditionId: lineage.nationalEditionId,
    productionMasterId: lineage.masterId,
    productionMasterVersion: lineage.versionRef,
    derivativeId: lineage.derivativeId,
    assetId,
  },
  masterVersion: lineage.masterVersion,
  role: lineage.derivativeId ? "METHOD_DERIVATIVE" : "PRODUCTION_MASTER",
  checksum,
  mimeType: "image/png",
  byteSize: 42n,
  storageReference: id("opaque-" + assetId.slice(-8)),
  provenance: evidence("asset-" + assetId.slice(-8)),
  createdAt: "2026-09-07T16:02:00.000Z",
});

async function createLineage(name, tenantId = tenantA) {
  const d = design(name + "-design", tenantId);
  const m = master(d.designId, name + "-master", tenantId);
  const v1 = version(m.masterId, 1, name, tenantId);
  assert.equal((await repository.createDesign(access(tenantId), d)).ok, true);
  assert.equal((await repository.createMaster(access(tenantId), m)).ok, true);
  assert.equal((await repository.createMasterVersion(access(tenantId), 0, v1)).ok, true);
  return { d, m, v1 };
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

test("design, master, initial version, current and exact history persist", async () => {
  const { m, v1 } = await createLineage("initial");
  assert.deepEqual(await repository.getCurrentMasterVersion(access(), m.masterId), { ok: true, value: v1 });
  assert.deepEqual(await repository.getMasterVersion(access(), m.masterId, 1), { ok: true, value: v1 });
  assert.deepEqual(await repository.listMasterVersions(access(), m.masterId), { ok: true, value: [v1] });
});

test("atomic supersession advances current while preserving exact immutable history", async () => {
  const { m, v1 } = await createLineage("supersession");
  const v2 = version(m.masterId, 2, "supersession");
  const advanced = await repository.supersedeMasterVersion(access(), 1, v2);
  assert.deepEqual(advanced, { ok: true, value: v2 });
  assert.deepEqual(await repository.getCurrentMasterVersion(access(), m.masterId), { ok: true, value: v2 });
  const exactOld = await repository.getMasterVersion(access(), m.masterId, 1);
  assert.equal(exactOld.ok, true);
  assert.equal(exactOld.value.lifecycle, "SUPERSEDED");
  const history = await repository.listMasterVersions(access(), m.masterId);
  assert.equal(history.ok, true);
  assert.deepEqual(history.value.map((item) => [item.version, item.lifecycle]),
    [[1, "SUPERSEDED"], [2, "ACTIVE"]]);
  assert.deepEqual(await repository.createMasterVersion(access(), 1,
    version(m.masterId, 2, "stale")), {
    ok: false,
    code: "STALE_VERSION",
    expectedVersion: 1,
    actualVersion: 2,
  });
  await assert.rejects(prisma.galleryMasterVersion.update({
    where: { tenantId_masterId_version: { tenantId: tenantA, masterId: m.masterId, version: 1 } },
    data: { versionRef: id("rewritten") },
  }), /Gallery master versions are immutable/);
  assert.deepEqual((await repository.getMasterVersion(access(), m.masterId, 1)).value.lifecycle,
    "SUPERSEDED");
  assert.equal(v1.versionRef, (await repository.getMasterVersion(access(), m.masterId, 1)).value.versionRef);
});

const raceRepositories = (clients) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryRepository(client.$extends({
    query: { galleryMasterVersion: { async create({ args, query }) {
      if (++arrived === 2) release();
      await gate;
      return query(args);
    } } },
  })));
};

test("two independent same-base writers produce one current winner and no lost history", async () => {
  const { m } = await createLineage("race");
  const second = new PrismaClient();
  try {
    const [left, right] = raceRepositories([prisma, second]);
    const results = await Promise.all([
      left.createMasterVersion(access(), 1, version(m.masterId, 2, "race-left")),
      right.createMasterVersion(access(), 1, version(m.masterId, 2, "race-right")),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    const loser = results.find((result) => !result.ok);
    assert.equal(loser.code, "STALE_VERSION");
    assert.equal(loser.expectedVersion, 1);
    assert.equal(loser.actualVersion, 2);
    const current = await repository.getCurrentMasterVersion(access(), m.masterId);
    assert.equal(current.ok, true);
    assert.equal(current.value.version, 2);
    const history = await repository.listMasterVersions(access(), m.masterId);
    assert.equal(history.ok, true);
    assert.equal(history.value.length, 2);
    assert.deepEqual(history.value.map((item) => item.lifecycle), ["SUPERSEDED", "ACTIVE"]);
  } finally {
    await second.$disconnect();
  }
});

test("derivative and same-checksum logical assets retain exact distinct lineage", async () => {
  const { d, m, v1 } = await createLineage("assets");
  const der = derivative(m.masterId, 1, "assets-derivative");
  assert.equal((await repository.createDerivative(access(), der)).ok, true);
  const lineage = {
    designId: d.designId,
    nationalEditionId: m.nationalEditionId,
    masterId: m.masterId,
    masterVersion: 1,
    versionRef: v1.versionRef,
    derivativeId: der.derivativeId,
  };
  const first = asset(lineage, id("asset-one"));
  const second = asset(lineage, id("asset-two"));
  assert.equal((await repository.registerAsset(access(), first)).ok, true);
  assert.equal((await repository.registerAsset(access(), second)).ok, true);
  const restored = await repository.getAssetLineage(access(), first.identity.assetId);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.value.design, d);
  assert.equal(restored.value.master.nationalEditionId, m.nationalEditionId);
  assert.deepEqual(restored.value.version, v1);
  assert.deepEqual(restored.value.derivative, der);
  assert.deepEqual(restored.value.asset, first);
  assert.equal(await prisma.galleryAsset.count({
    where: { tenantId: tenantA, checksum: first.checksum },
  }), 2);
});

test("tenant reads and writes fail closed without cross-tenant identity disclosure", async () => {
  const { d, m, v1 } = await createLineage("tenant");
  assert.deepEqual(await repository.getMasterVersion(access(tenantB), m.masterId, 1),
    { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await repository.createMasterVersion(access(tenantB), 1,
    version(m.masterId, 2, "tenant-foreign", tenantB)), {
    ok: false,
    code: "STALE_VERSION",
    expectedVersion: 1,
    actualVersion: undefined,
  });  assert.deepEqual(await repository.supersedeMasterVersion(access(tenantB), 1,
    version(m.masterId, 2, "tenant-foreign-supersede", tenantB)), {
    ok: false,
    code: "STALE_VERSION",
    expectedVersion: 1,
    actualVersion: undefined,
  });
  const crossDerivative = derivative(m.masterId, 1, "cross-tenant", tenantB);
  assert.deepEqual(await repository.createDerivative(access(tenantB), crossDerivative),
    { ok: false, code: "INVALID_LINEAGE" });  assert.equal(await prisma.galleryDerivative.count({
    where: { tenantId: tenantB, id: crossDerivative.derivativeId },
  }), 0);
  const fake = asset({
    designId: d.designId,
    nationalEditionId: m.nationalEditionId,
    masterId: m.masterId,
    masterVersion: 1,
    versionRef: v1.versionRef,
    derivativeId: id("missing-derivative"),
  }, id("cross-asset"), "sha256:1234", tenantB);
  assert.deepEqual(await repository.registerAsset(access(tenantB), fake),
    { ok: false, code: "INVALID_LINEAGE" });
  assert.equal((await repository.getCurrentMasterVersion(access(tenantB), m.masterId)).code, "NOT_FOUND");
});

test("invalid derivative parent tuple is rejected by the database-backed repository", async () => {
  const { d, m, v1 } = await createLineage("invalid-parent");
  const der = derivative(m.masterId, 1, "valid-parent");
  await repository.createDerivative(access(), der);
  const other = await createLineage("other-parent");
  const wrong = asset({
    designId: other.d.designId,
    nationalEditionId: other.m.nationalEditionId,
    masterId: other.m.masterId,
    masterVersion: 1,
    versionRef: other.v1.versionRef,
    derivativeId: der.derivativeId,
  }, id("wrong-parent-asset"));
  assert.deepEqual(await repository.registerAsset(access(), wrong),
    { ok: false, code: "INVALID_LINEAGE" });
  assert.equal(await prisma.galleryAsset.count({ where: { tenantId: tenantA, id: wrong.identity.assetId } }), 0);
  assert.equal(v1.version, 1);
  assert.equal(d.tenantId, tenantA);
});

test("failure after planned version insert rolls back pointer, history and supersession", async () => {
  const { m, v1 } = await createLineage("rollback");
  const failing = new PrismaGalleryRepository(prisma.$extends({
    query: { galleryMasterVersion: { async create({ args, query }) {
      await query(args);
      throw new Error("injected transaction failure");
    } } },
  }));
  const result = await failing.createMasterVersion(access(), 1, version(m.masterId, 2, "rollback-failed"));
  assert.deepEqual(result, { ok: false, code: "DATABASE_FAILURE" });
  assert.deepEqual(await repository.getCurrentMasterVersion(access(), m.masterId), { ok: true, value: v1 });
  assert.deepEqual(await repository.listMasterVersions(access(), m.masterId), { ok: true, value: [v1] });
  assert.equal(await prisma.galleryMasterVersion.count({
    where: { tenantId: tenantA, masterId: m.masterId, version: 2 },
  }), 0);
});

test("duplicates and authorization failures are typed deterministically", async () => {
  const d = design("duplicates");
  assert.equal((await repository.createDesign(access(), d)).ok, true);
  assert.deepEqual(await repository.createDesign(access(), d),
    { ok: false, code: "DUPLICATE_IDENTITY" });
  const forbidden = { tenantId: tenantA,
    authorization: { subjectId: id("outsider"), permissions: [] } };
  assert.deepEqual(await repository.getMasterVersion(forbidden, id("secret-master"), 1),
    { ok: false, code: "FORBIDDEN" });
  assert.deepEqual(await repository.createDesign(forbidden, design("forbidden")),
    { ok: false, code: "FORBIDDEN" });
  assert.deepEqual(await repository.recordRights(access(), {}), { ok: false, code: "INVALID_STATE" });
  assert.deepEqual(await repository.recordQualification(access(), {}), { ok: false, code: "INVALID_STATE" });
});