import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaGalleryAssetAuthorityBindingRepository } from "../../lib/gallery/asset-authority-binding.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { validEvidenceVector } from "../fixtures/authority-evidence-vectors.mjs";

const requiredEnvironment = (name) => {
  const value = process.env[name];
  assert.ok(value, `${name} must be explicitly configured for the isolated disposable target`);
  return value;
};

const expectedDatabase = requiredEnvironment("GALLERY_ASSET_AUTHORITY_BINDING_TEST_DATABASE");
const expectedUser = requiredEnvironment("GALLERY_ASSET_AUTHORITY_BINDING_TEST_USER");
const expectedHost = requiredEnvironment("GALLERY_ASSET_AUTHORITY_BINDING_TEST_HOST");
const expectedPort = Number(requiredEnvironment("GALLERY_ASSET_AUTHORITY_BINDING_TEST_PORT"));

assert.ok(process.env.DATABASE_URL, "DATABASE_URL must identify the pre-verified disposable target");
assert.notEqual(
  expectedDatabase,
  "nrdc_product_truth_cert",
  "Gallery Asset Authority Binding tests require a separate disposable database",
);
assert.equal(expectedUser, "pkg1b_test", "Gallery Asset Authority Binding tests require the restricted role");
assert.equal(expectedHost, "127.0.0.1", "Gallery Asset Authority Binding tests require the loopback endpoint");
assert.equal(expectedPort, 55445, "Gallery Asset Authority Binding tests require the guarded local port");

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const authorityBindings = new PrismaGalleryAssetAuthorityBindingRepository(prisma);
const prefix = `gallery-asset-authority-binding-${process.pid}-${Date.now()}`;
const id = (value) => `${prefix}-${value}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const authorizedIssuer = id("authorized-issuer");
const unauthorizedIssuer = id("unauthorized-issuer");
const at = (second) => `2026-09-13T12:00:${String(second).padStart(2, "0")}.000Z`;
const evidence = (name, second) => Object.freeze({
  ...validEvidenceVector,
  authorityReference: id(`authority-${name}`),
  evidenceReference: id(`evidence-${name}`),
  recordedAt: at(second),
});
const access = (
  tenantId = tenantA,
  subjectId = authorizedIssuer,
  permissions = ["custom-shop.operate"],
) => Object.freeze({
  tenantId,
  authorization: Object.freeze({ subjectId, permissions: Object.freeze([...permissions]) }),
});
const unauthorizedAccess = (tenantId = tenantA) => access(tenantId, unauthorizedIssuer, []);

async function seedAssetLineage(name, tenantId = tenantA, withSecondVersion = false) {
  const designId = id(`${name}-design`);
  const masterId = id(`${name}-master`);
  const nationalEditionId = id(`${name}-edition-ca`);
  const createVersion = async (version, second) => {
    const versionRef = id(`${name}-v${version}`);
    const derivativeId = id(`${name}-derivative-v${version}`);
    const assetId = id(`${name}-asset-v${version}`);
    assert.equal((await gallery.createMasterVersion(access(tenantId), version - 1, {
      tenantId,
      masterId,
      version,
      versionRef,
      lifecycle: "ACTIVE",
      provenance: evidence(`${name}-version-v${version}`, second),
      createdAt: at(second),
    })).ok, true);
    assert.equal((await gallery.createDerivative(access(tenantId), {
      tenantId,
      derivativeId,
      masterId,
      masterVersion: version,
      provenance: evidence(`${name}-derivative-v${version}`, second + 1),
      createdAt: at(second + 1),
    })).ok, true);
    assert.equal((await gallery.registerAsset(access(tenantId), {
      tenantId,
      identity: {
        designId,
        nationalEditionId,
        productionMasterId: masterId,
        productionMasterVersion: versionRef,
        derivativeId,
        assetId,
      },
      masterVersion: version,
      role: "PRESENTATION_ASSET",
      checksum: `sha256:${createHash("sha256").update(`${tenantId}:${assetId}`).digest("hex")}`,
      mimeType: "image/png",
      byteSize: BigInt(40 + version),
      storageReference: id(`${name}-opaque-storage-v${version}`),
      provenance: evidence(`${name}-asset-v${version}`, second + 2),
      createdAt: at(second + 2),
    })).ok, true);
    return Object.freeze({ version, versionRef, derivativeId, assetId });
  };

  assert.equal((await gallery.createDesign(access(tenantId), {
    tenantId,
    designId,
    createdAt: at(0),
  })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId,
    masterId,
    designId,
    nationalEditionId,
    currentVersion: 0,
    createdAt: at(1),
  })).ok, true);

  const v1 = await createVersion(1, 2);
  const lineage = { tenantId, designId, nationalEditionId, masterId, v1 };
  if (!withSecondVersion) return Object.freeze(lineage);
  return Object.freeze({ ...lineage, v2: await createVersion(2, 5) });
}

const bindingIdentity = (lineage, name, version = lineage.v1) => Object.freeze({
  tenantId: lineage.tenantId,
  bindingId: id(`${name}-binding`),
  masterId: lineage.masterId,
  masterVersion: version.version,
  assetId: version.assetId,
});

const bindingRequest = (
  lineage,
  { name, action, expectedVersion, evidenceSecond, version = lineage.v1 },
) => Object.freeze({
  ...bindingIdentity(lineage, name, version),
  eventId: id(`${name}-event-${expectedVersion}`),
  operationId: id(`${name}-operation-${expectedVersion}`),
  expectedVersion,
  action,
  provenance: evidence(`${name}-${action}`, evidenceSecond),
  createdAt: at(evidenceSecond),
});

async function captureBindingSnapshot(tenantId, bindingId) {
  const [aggregate, eventHistory] = await prisma.$transaction([
    prisma.galleryAssetAuthorityBinding.findUnique({
      where: { tenantId_id: { tenantId, id: bindingId } },
    }),
    prisma.galleryAssetAuthorityBindingEvent.findMany({
      where: { tenantId, bindingId },
      orderBy: [{ resultingVersion: "asc" }, { id: "asc" }],
    }),
  ]);
  return Object.freeze({ aggregate, eventHistory: Object.freeze(eventHistory), eventCount: eventHistory.length });
}

const directAggregateData = (lineage, name, second, overrides = {}) => ({
  tenantId: lineage.tenantId,
  id: id(`${name}-binding`),
  masterId: lineage.masterId,
  masterVersion: lineage.v1.version,
  assetId: lineage.v1.assetId,
  state: "ACTIVE",
  version: 0,
  createdAt: new Date(at(second)),
  updatedAt: new Date(at(second)),
  ...overrides,
});

const directEventData = (aggregate, name, second, overrides = {}) => ({
  tenantId: aggregate.tenantId,
  id: id(`${name}-event`),
  bindingId: aggregate.id,
  masterId: aggregate.masterId,
  masterVersion: aggregate.masterVersion,
  assetId: aggregate.assetId,
  operationId: id(`${name}-operation`),
  requestFingerprint: id(`${name}-fingerprint`),
  subjectId: authorizedIssuer,
  action: "ESTABLISH",
  previousState: null,
  resultingState: aggregate.state,
  previousVersion: null,
  resultingVersion: aggregate.version,
  provenance: evidence(name, second),
  createdAt: new Date(at(second)),
  ...overrides,
});

const assertDirectTransactionRejects = async (work, expected) => {
  await assert.rejects(prisma.$transaction(async (tx) => work(tx)), expected);
};

const isUniqueConstraintRejection = (error) => error?.code === "P2002";

const coordinatedRepositories = (clients, model, operation) => {
  let arrived = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return clients.map((client) => new PrismaGalleryAssetAuthorityBindingRepository(client.$extends({
    query: {
      [model]: {
        async [operation]({ args, query }) {
          arrived += 1;
          if (arrived === clients.length) release();
          await gate;
          return query(args);
        },
      },
    },
  })));
};

beforeAll(async () => {
  const rows = await prisma.$queryRawUnsafe(`
    SELECT current_database() AS database,
      current_user AS user,
      inet_server_addr() = $1::inet AS host_matches,
      inet_server_port() AS port,
      current_setting('session_replication_role') AS replication_role,
      role.rolsuper AS superuser,
      role.rolcreatedb AS create_database,
      role.rolcreaterole AS create_role,
      role.rolreplication AS replication,
      role.rolbypassrls AS bypass_rls
    FROM pg_roles role
    WHERE role.rolname = current_user
  `, expectedHost);

  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    database: expectedDatabase,
    user: expectedUser,
    host_matches: true,
    port: expectedPort,
    replication_role: "origin",
    superuser: false,
    create_database: false,
    create_role: false,
    replication: false,
    bypass_rls: false,
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("authorized establishment persists exact ACTIVE version-zero authority and event truth", async () => {
  const lineage = await seedAssetLineage("establishment");
  const request = bindingRequest(lineage, {
    name: "establishment",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 10,
  });

  const established = await authorityBindings.applyAuthorizedOperation(access(), request);
  assert.equal(established.ok, true);
  assert.deepEqual(established.value.binding, {
    tenantId: tenantA,
    bindingId: request.bindingId,
    masterId: lineage.masterId,
    masterVersion: lineage.v1.version,
    assetId: lineage.v1.assetId,
    state: "ACTIVE",
    version: 0,
    createdAt: request.createdAt,
    updatedAt: request.createdAt,
  });
  assert.equal(established.value.history.length, 1);
  assert.deepEqual({
    tenantId: established.value.history[0].tenantId,
    eventId: established.value.history[0].eventId,
    bindingId: established.value.history[0].bindingId,
    masterId: established.value.history[0].masterId,
    masterVersion: established.value.history[0].masterVersion,
    assetId: established.value.history[0].assetId,
    operationId: established.value.history[0].operationId,
    subjectId: established.value.history[0].subjectId,
    action: established.value.history[0].action,
    previousState: established.value.history[0].previousState,
    resultingState: established.value.history[0].resultingState,
    previousVersion: established.value.history[0].previousVersion,
    resultingVersion: established.value.history[0].resultingVersion,
    provenance: established.value.history[0].provenance,
  }, {
    tenantId: tenantA,
    eventId: request.eventId,
    bindingId: request.bindingId,
    masterId: lineage.masterId,
    masterVersion: lineage.v1.version,
    assetId: lineage.v1.assetId,
    operationId: request.operationId,
    subjectId: authorizedIssuer,
    action: "ESTABLISH",
    previousState: undefined,
    resultingState: "ACTIVE",
    previousVersion: undefined,
    resultingVersion: 0,
    provenance: request.provenance,
  });

  const persisted = await captureBindingSnapshot(tenantA, request.bindingId);
  assert.equal(persisted.eventCount, 1);
  assert.equal(persisted.eventHistory[0].previousState, null);
  assert.equal(persisted.eventHistory[0].previousVersion, null);
  assert.equal(persisted.eventHistory[0].subjectId, authorizedIssuer);
  assert.deepEqual(persisted.eventHistory[0].provenance, request.provenance);

  const current = await authorityBindings.readCurrent(access(), lineage.v1.assetId);
  assert.equal(current.ok, true);
  assert.equal(current.value.binding.bindingId, request.bindingId);
  assert.equal(current.value.binding.state, "ACTIVE");
  assert.equal(current.value.binding.version, 0);
});

test("basic lifecycle preserves sequential event truth and makes SUPERSEDED terminal", async () => {
  const lineage = await seedAssetLineage("lifecycle");
  const name = "lifecycle";
  const request = (action, expectedVersion, evidenceSecond) => Object.freeze({
    ...bindingRequest(lineage, { name, action, expectedVersion, evidenceSecond }),
    eventId: id(`${name}-${action.toLowerCase()}-event`),
    operationId: id(`${name}-${action.toLowerCase()}-operation`),
  });
  const establish = request("ESTABLISH", 0, 20);
  const invalidate = request("INVALIDATE", 0, 21);
  const reactivate = request("REACTIVATE", 1, 22);
  const supersede = request("SUPERSEDE", 2, 23);

  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const invalidated = await authorityBindings.applyAuthorizedOperation(access(), invalidate);
  assert.equal(invalidated.ok, true);
  assert.equal(invalidated.value.binding.state, "INVALIDATED");
  assert.equal(invalidated.value.binding.version, 1);
  assert.deepEqual(await authorityBindings.readCurrent(access(), lineage.v1.assetId), {
    ok: false,
    code: "NOT_FOUND",
  });

  const reactivated = await authorityBindings.applyAuthorizedOperation(access(), reactivate);
  assert.equal(reactivated.ok, true);
  assert.equal(reactivated.value.binding.state, "ACTIVE");
  assert.equal(reactivated.value.binding.version, 2);
  const current = await authorityBindings.readCurrent(access(), lineage.v1.assetId);
  assert.equal(current.ok, true);
  assert.equal(current.value.binding.state, "ACTIVE");
  assert.equal(current.value.binding.version, 2);

  const superseded = await authorityBindings.applyAuthorizedOperation(access(), supersede);
  assert.equal(superseded.ok, true);
  assert.equal(superseded.value.binding.state, "SUPERSEDED");
  assert.equal(superseded.value.binding.version, 3);
  assert.deepEqual(await authorityBindings.readCurrent(access(), lineage.v1.assetId), {
    ok: false,
    code: "NOT_FOUND",
  });

  const terminalAttempt = await authorityBindings.applyAuthorizedOperation(
    access(),
    Object.freeze({
      ...request("INVALIDATE", 3, 24),
      eventId: id(`${name}-terminal-invalidate-event`),
      operationId: id(`${name}-terminal-invalidate-operation`),
    }),
  );
  assert.deepEqual(terminalAttempt, { ok: false, code: "INVALID_TRANSITION" });

  const persisted = await captureBindingSnapshot(tenantA, establish.bindingId);
  assert.equal(persisted.aggregate.state, "SUPERSEDED");
  assert.equal(persisted.aggregate.version, 3);
  assert.equal(persisted.eventCount, 4);
  assert.deepEqual(persisted.eventHistory.map((event) => ({
    action: event.action,
    previousState: event.previousState,
    resultingState: event.resultingState,
    previousVersion: event.previousVersion,
    resultingVersion: event.resultingVersion,
  })), [
    { action: "ESTABLISH", previousState: null, resultingState: "ACTIVE", previousVersion: null, resultingVersion: 0 },
    { action: "INVALIDATE", previousState: "ACTIVE", resultingState: "INVALIDATED", previousVersion: 0, resultingVersion: 1 },
    { action: "REACTIVATE", previousState: "INVALIDATED", resultingState: "ACTIVE", previousVersion: 1, resultingVersion: 2 },
    { action: "SUPERSEDE", previousState: "ACTIVE", resultingState: "SUPERSEDED", previousVersion: 2, resultingVersion: 3 },
  ]);
  assert.deepEqual(persisted.eventHistory.map((event) => event.provenance), [
    establish.provenance,
    invalidate.provenance,
    reactivate.provenance,
    supersede.provenance,
  ]);
});

test("unauthorized establishment is rejected without aggregate or event persistence", async () => {
  const lineage = await seedAssetLineage("unauthorized-establishment");
  const request = bindingRequest(lineage, {
    name: "unauthorized-establishment",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 30,
  });

  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(unauthorizedAccess(), request),
    { ok: false, code: "FORBIDDEN" },
  );
  assert.deepEqual(
    await captureBindingSnapshot(tenantA, request.bindingId),
    { aggregate: null, eventHistory: [], eventCount: 0 },
  );
});

test("cross-tenant reads are concealed and mutation cannot alter authority history", async () => {
  const lineage = await seedAssetLineage("cross-tenant");
  const establish = bindingRequest(lineage, {
    name: "cross-tenant",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 31,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);

  assert.deepEqual(await authorityBindings.readCurrent(access(tenantB), lineage.v1.assetId), {
    ok: false,
    code: "NOT_FOUND",
  });
  assert.deepEqual(await authorityBindings.readHistory(access(tenantB), establish.bindingId), {
    ok: false,
    code: "NOT_FOUND",
  });
  const crossTenantMutation = Object.freeze({
    ...bindingRequest(lineage, {
      name: "cross-tenant",
      action: "INVALIDATE",
      expectedVersion: 0,
      evidenceSecond: 32,
    }),
    eventId: id("cross-tenant-invalidate-event"),
    operationId: id("cross-tenant-invalidate-operation"),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(tenantB), crossTenantMutation),
    { ok: false, code: "NOT_FOUND" },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("mismatched establishment and substituted mutation lineage fail without persistence", async () => {
  const authoritative = await seedAssetLineage("lineage-authoritative");
  const substitute = await seedAssetLineage("lineage-substitute");
  const mismatchedEstablishment = Object.freeze({
    ...bindingRequest(authoritative, {
      name: "lineage-mismatched-establishment",
      action: "ESTABLISH",
      expectedVersion: 0,
      evidenceSecond: 33,
    }),
    masterId: substitute.masterId,
  });

  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), mismatchedEstablishment),
    { ok: false, code: "LINEAGE_INVALID" },
  );
  assert.deepEqual(
    await captureBindingSnapshot(tenantA, mismatchedEstablishment.bindingId),
    { aggregate: null, eventHistory: [], eventCount: 0 },
  );

  const establish = bindingRequest(authoritative, {
    name: "lineage-substituted-mutation",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 34,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  const substitutedMutation = Object.freeze({
    ...bindingRequest(substitute, {
      name: "lineage-substitute-operation",
      action: "INVALIDATE",
      expectedVersion: 0,
      evidenceSecond: 35,
    }),
    bindingId: establish.bindingId,
  });

  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), substitutedMutation),
    { ok: false, code: "LINEAGE_INVALID" },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("unauthorized current and historical reads are concealed and mutation is rejected", async () => {
  const lineage = await seedAssetLineage("authorization-concealment");
  const establish = bindingRequest(lineage, {
    name: "authorization-concealment",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 36,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);

  assert.deepEqual(await authorityBindings.readCurrent(unauthorizedAccess(), lineage.v1.assetId), {
    ok: false,
    code: "NOT_FOUND",
  });
  assert.deepEqual(await authorityBindings.readHistory(unauthorizedAccess(), establish.bindingId), {
    ok: false,
    code: "NOT_FOUND",
  });
  const unauthorizedMutation = Object.freeze({
    ...bindingRequest(lineage, {
      name: "authorization-concealment",
      action: "INVALIDATE",
      expectedVersion: 0,
      evidenceSecond: 37,
    }),
    eventId: id("authorization-concealment-invalidate-event"),
    operationId: id("authorization-concealment-invalidate-operation"),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(unauthorizedAccess(), unauthorizedMutation),
    { ok: false, code: "FORBIDDEN" },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("identical operation replay is idempotent and conflicting reuse preserves history", async () => {
  const lineage = await seedAssetLineage("replay-integrity");
  const establish = bindingRequest(lineage, {
    name: "replay-integrity",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 38,
  });
  const initial = await authorityBindings.applyAuthorizedOperation(access(), establish);
  assert.equal(initial.ok, true);
  assert.equal(initial.replayed, false);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);

  const replay = await authorityBindings.applyAuthorizedOperation(access(), establish);
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.value, initial.value);
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  const conflictingReplay = Object.freeze({
    ...establish,
    eventId: id("replay-integrity-conflicting-event"),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), conflictingReplay),
    { ok: false, code: "IDEMPOTENCY_CONFLICT" },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("invalid lifecycle and stale expected versions preserve aggregate and event sequence", async () => {
  const lineage = await seedAssetLineage("cas-sequencing");
  const establish = bindingRequest(lineage, {
    name: "cas-sequencing",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 39,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const established = await captureBindingSnapshot(tenantA, establish.bindingId);

  const invalidTransition = Object.freeze({
    ...bindingRequest(lineage, {
      name: "cas-sequencing",
      action: "REACTIVATE",
      expectedVersion: 0,
      evidenceSecond: 40,
    }),
    eventId: id("cas-sequencing-invalid-transition-event"),
    operationId: id("cas-sequencing-invalid-transition-operation"),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), invalidTransition),
    { ok: false, code: "INVALID_TRANSITION" },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), established);

  const invalidate = Object.freeze({
    ...bindingRequest(lineage, {
      name: "cas-sequencing",
      action: "INVALIDATE",
      expectedVersion: 0,
      evidenceSecond: 41,
    }),
    eventId: id("cas-sequencing-invalidate-event"),
    operationId: id("cas-sequencing-invalidate-operation"),
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), invalidate)).ok, true);
  const invalidated = await captureBindingSnapshot(tenantA, establish.bindingId);
  assert.equal(invalidated.aggregate.state, "INVALIDATED");
  assert.equal(invalidated.aggregate.version, 1);
  assert.equal(invalidated.eventCount, 2);

  const stale = Object.freeze({
    ...bindingRequest(lineage, {
      name: "cas-sequencing",
      action: "REACTIVATE",
      expectedVersion: 0,
      evidenceSecond: 42,
    }),
    eventId: id("cas-sequencing-stale-event"),
    operationId: id("cas-sequencing-stale-operation"),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), stale),
    { ok: false, code: "STALE_STATE", actualVersion: 1 },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), invalidated);
});

test("malformed and nonfresh reactivation evidence is rejected without persisted mutation", async () => {
  const malformedLineage = await seedAssetLineage("malformed-evidence");
  const malformed = Object.freeze({
    ...bindingRequest(malformedLineage, {
      name: "malformed-evidence",
      action: "ESTABLISH",
      expectedVersion: 0,
      evidenceSecond: 43,
    }),
    provenance: Object.freeze({
      ...evidence("malformed-evidence", 43),
      recordedAt: "not-a-timestamp",
    }),
  });
  assert.deepEqual(
    await authorityBindings.applyAuthorizedOperation(access(), malformed),
    { ok: false, code: "INVALID_REQUEST" },
  );
  assert.deepEqual(
    await captureBindingSnapshot(tenantA, malformed.bindingId),
    { aggregate: null, eventHistory: [], eventCount: 0 },
  );

  const lineage = await seedAssetLineage("reactivation-evidence");
  const establish = bindingRequest(lineage, {
    name: "reactivation-evidence",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 44,
  });
  const invalidate = Object.freeze({
    ...bindingRequest(lineage, {
      name: "reactivation-evidence",
      action: "INVALIDATE",
      expectedVersion: 0,
      evidenceSecond: 45,
    }),
    eventId: id("reactivation-evidence-invalidate-event"),
    operationId: id("reactivation-evidence-invalidate-operation"),
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), invalidate)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);

  const reactivation = (name, provenance) => Object.freeze({
    ...bindingRequest(lineage, {
      name: "reactivation-evidence",
      action: "REACTIVATE",
      expectedVersion: 1,
      evidenceSecond: 46,
    }),
    eventId: id(`reactivation-evidence-${name}-event`),
    operationId: id(`reactivation-evidence-${name}-operation`),
    provenance: Object.freeze(provenance),
  });
  const unchangedReference = reactivation("unchanged-reference", {
    ...evidence("reactivation-changed-reference", 46),
    evidenceReference: invalidate.provenance.evidenceReference,
  });
  const equalChronology = reactivation("equal-chronology", {
    ...evidence("reactivation-equal-chronology", 46),
    recordedAt: invalidate.provenance.recordedAt,
  });
  const earlierChronology = reactivation("earlier-chronology", {
    ...evidence("reactivation-earlier-chronology", 44),
  });

  for (const rejected of [unchangedReference, equalChronology, earlierChronology]) {
    assert.deepEqual(
      await authorityBindings.applyAuthorizedOperation(access(), rejected),
      { ok: false, code: "INVALID_TRANSITION" },
    );
    assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
  }
});

test("aggregate guard rejects invalid establishment and prohibited deletion immediately", async () => {
  const lineage = await seedAssetLineage("direct-aggregate-boundary");
  for (const [name, overrides] of [
    ["direct-initial-state", { state: "INVALIDATED" }],
    ["direct-initial-version", { version: 1 }],
  ]) {
    const candidate = directAggregateData(lineage, name, 47, overrides);
    await assertDirectTransactionRejects(
      (tx) => tx.galleryAssetAuthorityBinding.create({ data: candidate }),
      /must begin ACTIVE at version zero/,
    );
    assert.deepEqual(
      await captureBindingSnapshot(tenantA, candidate.id),
      { aggregate: null, eventHistory: [], eventCount: 0 },
    );
  }

  const establish = bindingRequest(lineage, {
    name: "direct-aggregate-delete",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 47,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBinding.delete({
      where: { tenantId_id: { tenantId: tenantA, id: establish.bindingId } },
    }),
    /Gallery asset authority binding cannot be deleted/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("aggregate guard rejects identity lineage lifecycle and version rewrites", async () => {
  const lineage = await seedAssetLineage("direct-aggregate-rewrite");
  const substitute = await seedAssetLineage("direct-aggregate-rewrite-substitute");
  const establish = bindingRequest(lineage, {
    name: "direct-aggregate-rewrite",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 48,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  const where = { tenantId_id: { tenantId: tenantA, id: establish.bindingId } };

  for (const [data, expected] of [
    [{ id: id("direct-aggregate-rewritten-id"), state: "INVALIDATED", version: 1 },
      /identity, lineage, or version is invalid/],
    [{ assetId: substitute.v1.assetId, state: "INVALIDATED", version: 1 },
      /identity, lineage, or version is invalid/],
    [{ state: "ACTIVE", version: 1 }, /transition is invalid/],
    [{ state: "INVALIDATED", version: 2 }, /identity, lineage, or version is invalid/],
  ]) {
    await assertDirectTransactionRejects(
      (tx) => tx.galleryAssetAuthorityBinding.update({ where, data }),
      expected,
    );
    assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
  }
});

test("event guard rejects direct history updates and deletions without durable change", async () => {
  const lineage = await seedAssetLineage("direct-event-immutability");
  const establish = bindingRequest(lineage, {
    name: "direct-event-immutability",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 49,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  const where = { tenantId_id: { tenantId: tenantA, id: establish.eventId } };

  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBindingEvent.update({
      where,
      data: { subjectId: id("rewritten-subject") },
    }),
    /Gallery asset authority binding event history is immutable/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBindingEvent.delete({ where }),
    /Gallery asset authority binding event history is immutable/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("event guard and unique indexes reject invalid direct event material atomically", async () => {
  const lineage = await seedAssetLineage("direct-event-validation");
  const substitute = await seedAssetLineage("direct-event-validation-substitute");
  const establish = bindingRequest(lineage, {
    name: "direct-event-validation",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 50,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  const aggregate = before.aggregate;

  const malformedProvenance = directEventData(aggregate, "direct-event-malformed-provenance", 51, {
    provenance: { ...evidence("direct-event-malformed-provenance", 51), recordedAt: "invalid" },
  });
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBindingEvent.create({ data: malformedProvenance }),
    /event provenance is invalid/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  const invalidEstablishment = directEventData(aggregate, "direct-event-invalid-establishment", 52, {
    action: "INVALIDATE",
  });
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBindingEvent.create({ data: invalidEstablishment }),
    /establishment event is invalid/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  for (const [name, overrides] of [
    ["tenant", { tenantId: tenantB }],
    ["binding", { bindingId: id("missing-binding") }],
    ["asset", { assetId: substitute.v1.assetId }],
  ]) {
    const mismatched = directEventData(aggregate, `direct-event-mismatched-${name}`, 52, overrides);
    await assertDirectTransactionRejects(
      (tx) => tx.galleryAssetAuthorityBindingEvent.create({ data: mismatched }),
      /event does not match its aggregate/,
    );
    assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
  }

  const invalidLifecycle = directEventData(aggregate, "direct-event-invalid-lifecycle", 53, {
    action: "SUPERSEDE",
    previousState: "ACTIVE",
    resultingState: "INVALIDATED",
    previousVersion: 0,
    resultingVersion: 1,
  });
  await assertDirectTransactionRejects(async (tx) => {
    await tx.galleryAssetAuthorityBinding.update({
      where: { tenantId_id: { tenantId: tenantA, id: establish.bindingId } },
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(53)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: invalidLifecycle });
  }, /event transition is invalid/);
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  const invalidSequence = directEventData(aggregate, "direct-event-invalid-sequence", 53, {
    action: "INVALIDATE",
    previousState: "ACTIVE",
    resultingState: "INVALIDATED",
    previousVersion: null,
    resultingVersion: 1,
  });
  await assertDirectTransactionRejects(async (tx) => {
    await tx.galleryAssetAuthorityBinding.update({
      where: { tenantId_id: { tenantId: tenantA, id: establish.bindingId } },
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(53)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: invalidSequence });
  }, /event version sequence is invalid/);
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  const duplicateVersion = directEventData(aggregate, "direct-event-duplicate-version", 54);
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBindingEvent.create({ data: duplicateVersion }),
    isUniqueConstraintRejection,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);

  const otherLineage = await seedAssetLineage("direct-event-operation-uniqueness");
  const otherAggregate = directAggregateData(otherLineage, "direct-event-operation-uniqueness", 54);
  const duplicateOperation = directEventData(otherAggregate, "direct-event-operation-uniqueness", 54, {
    operationId: before.eventHistory[0].operationId,
  });
  await assertDirectTransactionRejects(async (tx) => {
    await tx.galleryAssetAuthorityBinding.create({ data: otherAggregate });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: duplicateOperation });
  }, isUniqueConstraintRejection);
  assert.deepEqual(
    await captureBindingSnapshot(tenantA, otherAggregate.id),
    { aggregate: null, eventHistory: [], eventCount: 0 },
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("deferred completeness rejects aggregate establishment and mutation without events", async () => {
  const establishmentLineage = await seedAssetLineage("deferred-missing-establishment");
  const aggregate = directAggregateData(
    establishmentLineage,
    "deferred-missing-establishment",
    55,
  );
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBinding.create({ data: aggregate }),
    /transition requires exactly one immutable event/,
  );
  assert.deepEqual(
    await captureBindingSnapshot(tenantA, aggregate.id),
    { aggregate: null, eventHistory: [], eventCount: 0 },
  );

  const mutationLineage = await seedAssetLineage("deferred-missing-mutation");
  const establish = bindingRequest(mutationLineage, {
    name: "deferred-missing-mutation",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 55,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  await assertDirectTransactionRejects(
    (tx) => tx.galleryAssetAuthorityBinding.update({
      where: { tenantId_id: { tenantId: tenantA, id: establish.bindingId } },
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(56)) },
    }),
    /transition requires exactly one immutable event/,
  );
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("deferred completeness accepts exact atomic establishment and lifecycle event pairs", async () => {
  const lineage = await seedAssetLineage("deferred-valid-atomic");
  const aggregate = directAggregateData(lineage, "deferred-valid-atomic", 56);
  const establishmentEvent = directEventData(aggregate, "deferred-valid-atomic", 56);
  await prisma.$transaction(async (tx) => {
    await tx.galleryAssetAuthorityBinding.create({ data: aggregate });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: establishmentEvent });
  });
  const established = await captureBindingSnapshot(tenantA, aggregate.id);
  assert.equal(established.aggregate.state, "ACTIVE");
  assert.equal(established.aggregate.version, 0);
  assert.equal(established.eventCount, 1);

  const invalidationEvent = directEventData(aggregate, "deferred-valid-invalidation", 57, {
    action: "INVALIDATE",
    previousState: "ACTIVE",
    resultingState: "INVALIDATED",
    previousVersion: 0,
    resultingVersion: 1,
  });
  await prisma.$transaction(async (tx) => {
    await tx.galleryAssetAuthorityBinding.update({
      where: { tenantId_id: { tenantId: tenantA, id: aggregate.id } },
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(57)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: invalidationEvent });
  });
  const invalidated = await captureBindingSnapshot(tenantA, aggregate.id);
  assert.equal(invalidated.aggregate.state, "INVALIDATED");
  assert.equal(invalidated.aggregate.version, 1);
  assert.equal(invalidated.eventCount, 2);
  assert.deepEqual(invalidated.eventHistory.map((event) => event.action), [
    "ESTABLISH",
    "INVALIDATE",
  ]);
});

test("deferred row checks accept multiple sequential transitions with every exact event", async () => {
  const lineage = await seedAssetLineage("deferred-multiple-transitions");
  const establish = bindingRequest(lineage, {
    name: "deferred-multiple-transitions",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 55,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const initial = await captureBindingSnapshot(tenantA, establish.bindingId);
  const aggregate = initial.aggregate;
  const invalidation = directEventData(aggregate, "deferred-multiple-invalidation", 56, {
    action: "INVALIDATE",
    previousState: "ACTIVE",
    resultingState: "INVALIDATED",
    previousVersion: 0,
    resultingVersion: 1,
  });
  const reactivation = directEventData(aggregate, "deferred-multiple-reactivation", 57, {
    action: "REACTIVATE",
    previousState: "INVALIDATED",
    resultingState: "ACTIVE",
    previousVersion: 1,
    resultingVersion: 2,
  });
  const supersession = directEventData(aggregate, "deferred-multiple-supersession", 58, {
    action: "SUPERSEDE",
    previousState: "ACTIVE",
    resultingState: "SUPERSEDED",
    previousVersion: 2,
    resultingVersion: 3,
  });

  await prisma.$transaction(async (tx) => {
    const where = { tenantId_id: { tenantId: tenantA, id: establish.bindingId } };
    await tx.galleryAssetAuthorityBinding.update({
      where,
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(56)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: invalidation });
    await tx.galleryAssetAuthorityBinding.update({
      where,
      data: { state: "ACTIVE", version: 2, updatedAt: new Date(at(57)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: reactivation });
    await tx.galleryAssetAuthorityBinding.update({
      where,
      data: { state: "SUPERSEDED", version: 3, updatedAt: new Date(at(58)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: supersession });
  });

  const persisted = await captureBindingSnapshot(tenantA, establish.bindingId);
  assert.equal(persisted.aggregate.state, "SUPERSEDED");
  assert.equal(persisted.aggregate.version, 3);
  assert.equal(persisted.eventCount, 4);
  assert.deepEqual(persisted.eventHistory.map((event) => [
    event.action,
    event.previousVersion,
    event.resultingVersion,
  ]), [
    ["ESTABLISH", null, 0],
    ["INVALIDATE", 0, 1],
    ["REACTIVATE", 1, 2],
    ["SUPERSEDE", 2, 3],
  ]);
});

test("missing intermediate history reaches the immediate guard before deferred completeness", async () => {
  const lineage = await seedAssetLineage("missing-intermediate-boundary");
  const establish = bindingRequest(lineage, {
    name: "missing-intermediate-boundary",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 55,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const before = await captureBindingSnapshot(tenantA, establish.bindingId);
  const terminalEvent = directEventData(before.aggregate, "missing-intermediate-terminal", 57, {
    action: "REACTIVATE",
    previousState: "INVALIDATED",
    resultingState: "ACTIVE",
    previousVersion: 1,
    resultingVersion: 2,
  });

  await assertDirectTransactionRejects(async (tx) => {
    const where = { tenantId_id: { tenantId: tenantA, id: establish.bindingId } };
    await tx.galleryAssetAuthorityBinding.update({
      where,
      data: { state: "INVALIDATED", version: 1, updatedAt: new Date(at(56)) },
    });
    await tx.galleryAssetAuthorityBinding.update({
      where,
      data: { state: "ACTIVE", version: 2, updatedAt: new Date(at(57)) },
    });
    await tx.galleryAssetAuthorityBindingEvent.create({ data: terminalEvent });
  }, /event history correspondence is invalid/);
  assert.deepEqual(await captureBindingSnapshot(tenantA, establish.bindingId), before);
});

test("concurrent CAS mutations from one authority version produce one consistent winner", async () => {
  const lineage = await seedAssetLineage("concurrent-cas");
  const establish = bindingRequest(lineage, {
    name: "concurrent-cas",
    action: "ESTABLISH",
    expectedVersion: 0,
    evidenceSecond: 58,
  });
  assert.equal((await authorityBindings.applyAuthorizedOperation(access(), establish)).ok, true);
  const requests = [
    Object.freeze({
      ...bindingRequest(lineage, {
        name: "concurrent-cas",
        action: "INVALIDATE",
        expectedVersion: 0,
        evidenceSecond: 59,
      }),
      eventId: id("concurrent-cas-invalidate-event"),
      operationId: id("concurrent-cas-invalidate-operation"),
    }),
    Object.freeze({
      ...bindingRequest(lineage, {
        name: "concurrent-cas",
        action: "SUPERSEDE",
        expectedVersion: 0,
        evidenceSecond: 59,
      }),
      eventId: id("concurrent-cas-supersede-event"),
      operationId: id("concurrent-cas-supersede-operation"),
    }),
  ];
  const clients = [new PrismaClient(), new PrismaClient()];
  try {
    const repositories = coordinatedRepositories(
      clients,
      "galleryAssetAuthorityBinding",
      "updateMany",
    );
    const results = await Promise.all(repositories.map((repository, index) =>
      repository.applyAuthorizedOperation(access(), requests[index])));
    const winnerIndex = results.findIndex((result) => result.ok);
    const failures = results.filter((result) => !result.ok);
    assert.notEqual(winnerIndex, -1);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].code, "STALE_STATE");

    const persisted = await captureBindingSnapshot(tenantA, establish.bindingId);
    const winningRequest = requests[winnerIndex];
    assert.equal(persisted.aggregate.version, 1);
    assert.equal(
      persisted.aggregate.state,
      winningRequest.action === "INVALIDATE" ? "INVALIDATED" : "SUPERSEDED",
    );
    assert.equal(persisted.eventCount, 2);
    assert.deepEqual(persisted.eventHistory.map((event) => event.operationId), [
      establish.operationId,
      winningRequest.operationId,
    ]);
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()));
  }
});

test("concurrent tenant operation reuse commits one authority and rolls back its competitor", async () => {
  const lineages = await Promise.all([
    seedAssetLineage("concurrent-operation-left"),
    seedAssetLineage("concurrent-operation-right"),
  ]);
  const sharedOperationId = id("concurrent-shared-operation");
  const requests = lineages.map((lineage, index) => Object.freeze({
    ...bindingRequest(lineage, {
      name: `concurrent-operation-${index}`,
      action: "ESTABLISH",
      expectedVersion: 0,
      evidenceSecond: 59,
    }),
    operationId: sharedOperationId,
  }));
  const clients = [new PrismaClient(), new PrismaClient()];
  try {
    const repositories = coordinatedRepositories(
      clients,
      "galleryAssetAuthorityBindingEvent",
      "create",
    );
    const results = await Promise.all(repositories.map((repository, index) =>
      repository.applyAuthorizedOperation(access(), requests[index])));
    const winnerIndex = results.findIndex((result) => result.ok);
    const loserIndex = winnerIndex === 0 ? 1 : 0;
    assert.notEqual(winnerIndex, -1);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(results.filter((result) => !result.ok).length, 1);
    assert.ok(
      results[loserIndex].code === "IDEMPOTENCY_CONFLICT"
        || results[loserIndex].code === "STALE_STATE",
    );
    assert.equal(await prisma.galleryAssetAuthorityBindingEvent.count({
      where: { tenantId: tenantA, operationId: sharedOperationId },
    }), 1);

    const winner = await captureBindingSnapshot(tenantA, requests[winnerIndex].bindingId);
    const loser = await captureBindingSnapshot(tenantA, requests[loserIndex].bindingId);
    assert.equal(winner.aggregate.state, "ACTIVE");
    assert.equal(winner.aggregate.version, 0);
    assert.equal(winner.eventCount, 1);
    assert.equal(winner.eventHistory[0].operationId, sharedOperationId);
    assert.deepEqual(loser, { aggregate: null, eventHistory: [], eventCount: 0 });
  } finally {
    await Promise.all(clients.map((client) => client.$disconnect()));
  }
});
