import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { beforeAll, afterAll, test } from "vitest";
import { decodePersistedRightsAssessment, evaluateCustomerPresentationRights, evaluateNrdcRights } from "../../lib/domain/rights.ts";
import { PrismaGalleryCustomerPresentationRepository, PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";

const prisma = new PrismaClient();
const presentations = new PrismaGalleryCustomerPresentationRepository(prisma);
const gallery = new PrismaGalleryRepository(prisma);
const prefix = `gallery-customer-presentation-${process.pid}-${Date.now()}`;
const id = (value) => `${prefix}-${value}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const actor = id("human-curator");
const access = (tenantId = tenantA, permissions = ["custom-shop.operate"]) => ({ tenantId, authorization: { subjectId: actor, permissions } });
const at = (second) => `2026-09-13T12:00:${String(second).padStart(2, "0")}.000Z`;
const evidence = (name, second = 0) => ({ evidenceReference: id(`evidence-${name}`), authorityReference: id(`authority-${name}`), recordedAt: at(second) });
const informative = (title = "Curated presentation") => ({ title, shortLabel: "Curated", caption: "Human-curated customer context.", accessibilityKind: "INFORMATIVE", altText: "A black embroidered patch shown against a neutral background.", role: "PRIMARY", groupKey: "featured", displayOrder: 2, locale: "en-CA" });
const decorative = () => ({ title: "Decorative divider", accessibilityKind: "DECORATIVE", role: "DETAIL", displayOrder: 3, locale: "en-CA" });

async function seed(name, tenantId = tenantA) {
  const designId = id(`${name}-design`); const masterId = id(`${name}-master`); const assetId = id(`${name}-asset`); const nationalEditionId = id(`${name}-edition`);
  await prisma.galleryDesign.create({ data: { tenantId, id: designId, createdAt: new Date(at(0)) } });
  await prisma.galleryProductionMaster.create({ data: { tenantId, id: masterId, designId, nationalEditionId, currentVersion: 1, createdAt: new Date(at(1)) } });
  await prisma.galleryMasterVersion.create({ data: { tenantId, masterId, version: 1, versionRef: id(`${name}-v1`), lifecycle: "ACTIVE", provenance: evidence(`${name}-version`, 2), createdAt: new Date(at(2)) } });
  await prisma.galleryAsset.create({ data: { tenantId, id: assetId, masterId, masterVersion: 1, role: "PRESENTATION_ASSET", checksum: `sha256:${name}`, mimeType: "image/png", byteSize: 42n, storageReference: id(`${name}-storage`), provenance: evidence(`${name}-asset`, 3), createdAt: new Date(at(3)) } });
  return { tenantId, designId, nationalEditionId, masterId, masterVersion: 1, versionRef: id(`${name}-v1`), assetId };
}
function request(lineage, name, action = "ESTABLISH", expectedVersion = 0, metadata = informative()) {
  return { presentationId: id(`${name}-presentation`), eventId: id(`${name}-event-${expectedVersion}`), operationId: id(`${name}-operation-${expectedVersion}`), mediaId: id(`${name}-media`), masterId: lineage.masterId, masterVersion: lineage.masterVersion, assetId: lineage.assetId, expectedVersion, action, metadata, provenance: evidence(`${name}-${action}`, 10 + expectedVersion), createdAt: at(10 + expectedVersion) };
}
function assessment(lineage, purpose = "CUSTOMER_PRESENTATION", decision = "ALLOW", consent = [{ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", decidedAt: at(4), policyVersion: "policy-v1" }]) {
  return { contractVersion: "NRDC-RIGHTS-1", tenantId: lineage.tenantId, identity: { designId: lineage.designId, nationalEditionId: lineage.nationalEditionId, productionMasterId: lineage.masterId, productionMasterVersion: lineage.versionRef, assetId: lineage.assetId }, purpose, usageDecision: decision, restrictionCodes: [], requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"], consent, provenance: evidence("rights", 4), decisionReasons: [], decisionAuthorityReference: id("human-rights-authority"), actorClass: "HUMAN", decisionVersion: 1 };
}

async function captureCustomerPresentationSnapshot(tenantId, presentationId) {
  const [aggregate, eventHistory] = await prisma.$transaction([
    prisma.galleryCustomerPresentation.findUnique({
      where: { tenantId_id: { tenantId, id: presentationId } },
      select: {
        tenantId: true,
        id: true,
        mediaId: true,
        masterId: true,
        masterVersion: true,
        assetId: true,
        state: true,
        version: true,
        title: true,
        shortLabel: true,
        caption: true,
        accessibilityKind: true,
        altText: true,
        role: true,
        groupKey: true,
        displayOrder: true,
        locale: true,
      },
    }),
    prisma.galleryCustomerPresentationEvent.findMany({
      where: { tenantId, presentationId },
      orderBy: [{ resultingVersion: "asc" }, { id: "asc" }],
      select: {
        tenantId: true,
        id: true,
        presentationId: true,
        masterId: true,
        masterVersion: true,
        assetId: true,
        operationId: true,
        action: true,
        previousState: true,
        resultingState: true,
        previousVersion: true,
        resultingVersion: true,
        metadataSnapshot: true,
      },
    }),
  ], { isolationLevel: "RepeatableRead" });
  return { aggregate, eventCount: eventHistory.length, eventHistory };
}

function customerPresentationAggregateFixture(lineage, name, metadata = informative(), overrides = {}) {
  const prepared = request(lineage, name, "ESTABLISH", 0, metadata);
  return {
    tenantId: lineage.tenantId,
    presentationId: prepared.presentationId,
    mediaId: prepared.mediaId,
    masterId: prepared.masterId,
    masterVersion: prepared.masterVersion,
    assetId: prepared.assetId,
    state: "DRAFT",
    version: 0,
    metadata: structuredClone(prepared.metadata),
    createdAt: at(20),
    updatedAt: at(20),
    ...overrides,
  };
}

function customerPresentationEventFixture(aggregate, name, overrides = {}) {
  return {
    tenantId: aggregate.tenantId,
    eventId: id(`${name}-event`),
    presentationId: aggregate.presentationId,
    masterId: aggregate.masterId,
    masterVersion: aggregate.masterVersion,
    assetId: aggregate.assetId,
    operationId: id(`${name}-operation`),
    requestFingerprint: id(`${name}-fingerprint`),
    subjectId: actor,
    action: "ESTABLISH",
    previousState: null,
    resultingState: "DRAFT",
    previousVersion: null,
    resultingVersion: 0,
    metadataSnapshot: structuredClone(aggregate.metadata),
    provenance: evidence(name, 20),
    createdAt: at(20),
    ...overrides,
  };
}

const createCustomerPresentationAggregate = (tx, aggregate) => tx.$executeRaw`
  INSERT INTO "GalleryCustomerPresentation" (
    "tenantId", "id", "mediaId", "masterId", "masterVersion", "assetId",
    "state", "version", "title", "shortLabel", "caption", "accessibilityKind",
    "altText", "role", "groupKey", "displayOrder", "locale", "createdAt", "updatedAt"
  ) VALUES (
    ${aggregate.tenantId}, ${aggregate.presentationId}, ${aggregate.mediaId},
    ${aggregate.masterId}, ${aggregate.masterVersion}, ${aggregate.assetId},
    ${aggregate.state}, ${aggregate.version}, ${aggregate.metadata.title},
    ${aggregate.metadata.shortLabel ?? null}, ${aggregate.metadata.caption ?? null},
    ${aggregate.metadata.accessibilityKind}, ${aggregate.metadata.altText ?? null},
    ${aggregate.metadata.role}, ${aggregate.metadata.groupKey ?? null},
    ${aggregate.metadata.displayOrder}, ${aggregate.metadata.locale},
    ${new Date(aggregate.createdAt)}, ${new Date(aggregate.updatedAt)}
  )`;

const advanceCustomerPresentationAggregate = (tx, aggregate, transition) => tx.$executeRaw`
  UPDATE "GalleryCustomerPresentation"
  SET "state" = ${transition.resultingState},
      "version" = ${transition.resultingVersion},
      "title" = ${transition.metadata.title},
      "shortLabel" = ${transition.metadata.shortLabel ?? null},
      "caption" = ${transition.metadata.caption ?? null},
      "accessibilityKind" = ${transition.metadata.accessibilityKind},
      "altText" = ${transition.metadata.altText ?? null},
      "role" = ${transition.metadata.role},
      "groupKey" = ${transition.metadata.groupKey ?? null},
      "displayOrder" = ${transition.metadata.displayOrder},
      "locale" = ${transition.metadata.locale},
      "updatedAt" = ${new Date(transition.updatedAt)}
  WHERE "tenantId" = ${aggregate.tenantId}
    AND "id" = ${aggregate.presentationId}
    AND "state" = ${transition.previousState}
    AND "version" = ${transition.previousVersion}`;

const insertCustomerPresentationEvent = (tx, event) => tx.$executeRaw`
  INSERT INTO "GalleryCustomerPresentationEvent" (
    "tenantId", "id", "presentationId", "masterId", "masterVersion", "assetId",
    "operationId", "requestFingerprint", "subjectId", "action", "previousState",
    "resultingState", "previousVersion", "resultingVersion", "metadataSnapshot",
    "provenance", "createdAt"
  ) VALUES (
    ${event.tenantId}, ${event.eventId}, ${event.presentationId}, ${event.masterId},
    ${event.masterVersion}, ${event.assetId}, ${event.operationId},
    ${event.requestFingerprint}, ${event.subjectId}, ${event.action},
    ${event.previousState}, ${event.resultingState}, ${event.previousVersion},
    ${event.resultingVersion}, ${JSON.stringify(event.metadataSnapshot)}::jsonb,
    ${JSON.stringify(event.provenance)}::jsonb, ${new Date(event.createdAt)}
  )`;

const assertCustomerPresentationSnapshotUnchanged = (before, after) => assert.deepEqual(after, before);

beforeAll(async () => {
  const rows = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(rows[0].database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(rows[0].user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");
});
afterAll(async () => prisma.$disconnect());

test("CUSTOMER_PRESENTATION is fail-closed, consent-bound, and isolated bidirectionally from editor and legacy rights", async () => {
  const lineage = await seed("rights"); const scope = { tenantId: tenantA, identity: assessment(lineage).identity };
  assert.equal(evaluateCustomerPresentationRights(undefined, scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage, "EDITOR_REUSE"), scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage), scope).allowed, true);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage, "CUSTOMER_PRESENTATION", "DENY"), scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage, "CUSTOMER_PRESENTATION", "REQUIRE_REVIEW"), scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights({ ...assessment(lineage), tenantId: tenantB }, scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights({ ...assessment(lineage), identity: { ...scope.identity, assetId: id("wrong") } }, scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage, "CUSTOMER_PRESENTATION", "ALLOW", []), scope).allowed, false);
  assert.equal(evaluateCustomerPresentationRights(assessment(lineage, "CUSTOMER_PRESENTATION", "ALLOW", [{ purpose: "CUSTOM_SHOP_GALLERY", status: "REVOKED", decidedAt: at(5), policyVersion: "policy-v1" }]), scope).allowed, false);
  assert.equal(evaluateNrdcRights(assessment(lineage), { ...scope, purpose: "EDITOR_REUSE" }).decision, "REQUIRE_REVIEW");
  const legacy = decodePersistedRightsAssessment({ tenantId: tenantA, identity: scope.identity, purpose: "EDITOR_REFERENCE", rights: "REUSABLE_FAFO_ASSET", decision: "ALLOWED", requiredConsentPurposes: [], consent: [], provenance: evidence("legacy") });
  assert.equal(legacy?.purpose, "EDITOR_REUSE");
});

test("migration performs no presentation or CUSTOMER_PRESENTATION rights backfill", async () => {
  const lineage = await seed("no-backfill");
  await prisma.galleryRightsAssessment.create({ data: { tenantId: tenantA, id: id("old-editor-right"), masterId: lineage.masterId, masterVersion: 1, assetId: lineage.assetId, purpose: "EDITOR_REUSE", decision: "ALLOW", assessment: assessment(lineage, "EDITOR_REUSE"), provenance: evidence("old-editor"), createdAt: new Date(at(6)) } });
  assert.equal(await prisma.galleryCustomerPresentation.count({ where: { tenantId: tenantA, assetId: lineage.assetId } }), 0);
  assert.equal(await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA, assetId: lineage.assetId, purpose: "CUSTOMER_PRESENTATION" } }), 0);
});

test("DRAFT, READY update, and terminal RETIRED transitions preserve exact immutable snapshots", async () => {
  const lineage = await seed("lifecycle"); const establish = request(lineage, "lifecycle");
  const created = await presentations.apply(access(), establish); assert.equal(created.ok, true); assert.equal(created.value.presentation.state, "DRAFT"); assert.equal(created.value.presentation.version, 0); assert.equal(created.value.history.length, 1);
  const ready = await presentations.apply(access(), { ...establish, eventId: id("lifecycle-event-1"), operationId: id("lifecycle-operation-1"), action: "MARK_READY", expectedVersion: 0, createdAt: at(11) }); assert.equal(ready.ok, true); assert.equal(ready.value.presentation.state, "READY");
  const updatedMetadata = informative("Updated by the human curator");
  const updated = await presentations.apply(access(), { ...establish, eventId: id("lifecycle-event-2"), operationId: id("lifecycle-operation-2"), action: "UPDATE_METADATA", expectedVersion: 1, metadata: updatedMetadata, createdAt: at(12) }); assert.equal(updated.ok, true); assert.equal(updated.value.presentation.version, 2); assert.equal(updated.value.history[0].metadataSnapshot.title, "Curated presentation");
  const retired = await presentations.apply(access(), { ...establish, eventId: id("lifecycle-event-3"), operationId: id("lifecycle-operation-3"), action: "RETIRE", expectedVersion: 2, metadata: updatedMetadata, createdAt: at(13) }); assert.equal(retired.ok, true); assert.equal(retired.value.presentation.state, "RETIRED"); assert.deepEqual(retired.value.history.map((event) => event.resultingVersion), [0,1,2,3]);
  const terminal = await presentations.apply(access(), { ...establish, eventId: id("lifecycle-event-4"), operationId: id("lifecycle-operation-4"), action: "UPDATE_METADATA", expectedVersion: 3, metadata: updatedMetadata, createdAt: at(14) }); assert.deepEqual(terminal, { ok: false, code: "INVALID_TRANSITION" });
});

test("CAS failure is atomic and operation replay is response-loss safe while fingerprint conflict fails", async () => {
  const lineage = await seed("cas"); const establish = request(lineage, "cas"); const first = await presentations.apply(access(), establish); assert.equal(first.ok, true);
  const replay = await presentations.apply(access(), establish); assert.equal(replay.ok, true); assert.equal(replay.replayed, true); assert.equal(replay.value.history.length, 1);
  const conflict = await presentations.apply(access(), { ...establish, metadata: informative("Different request") }); assert.deepEqual(conflict, { ok: false, code: "IDEMPOTENCY_CONFLICT" });
  const stale = await presentations.apply(access(), { ...establish, eventId: id("cas-stale-event"), operationId: id("cas-stale-operation"), action: "UPDATE_METADATA", expectedVersion: 7, createdAt: at(17) }); assert.equal(stale.ok, false); assert.equal(stale.code, "STALE_STATE");
  assert.equal(await prisma.galleryCustomerPresentationEvent.count({ where: { tenantId: tenantA, presentationId: establish.presentationId } }), 1);
});

test("accessibility rules reject fabricated/blank informative text and decorative text at application and database boundaries", async () => {
  const a = await seed("access-a"); const blank = await presentations.apply(access(), request(a, "access-a", "ESTABLISH", 0, { ...informative(), altText: "  " })); assert.deepEqual(blank, { ok: false, code: "INVALID_REQUEST" });
  const b = await seed("access-b"); const decorated = await presentations.apply(access(), request(b, "access-b", "ESTABLISH", 0, { ...decorative(), altText: "not allowed" })); assert.deepEqual(decorated, { ok: false, code: "INVALID_REQUEST" });
  const c = await seed("access-c"); const okay = await presentations.apply(access(), request(c, "access-c", "ESTABLISH", 0, decorative())); assert.equal(okay.ok, true); assert.equal(okay.value.presentation.altText, undefined);
});

test("tenant-scoped reads conceal existence and exact lineage cannot bind or be rebound", async () => {
  const lineage = await seed("tenant-lineage"); const establish = request(lineage, "tenant-lineage"); assert.equal((await presentations.apply(access(), establish)).ok, true);
  assert.deepEqual(await presentations.read(access(tenantB), establish.presentationId), { ok: false, code: "NOT_FOUND" });
  const crossTenant = await presentations.apply(access(tenantB), { ...establish, presentationId: id("cross-presentation"), eventId: id("cross-event"), operationId: id("cross-operation"), mediaId: id("cross-media") }); assert.deepEqual(crossTenant, { ok: false, code: "NOT_FOUND" });
  const wrong = await seed("wrong-lineage"); const rebound = await presentations.apply(access(), { ...establish, eventId: id("rebind-event"), operationId: id("rebind-operation"), action: "UPDATE_METADATA", expectedVersion: 0, assetId: wrong.assetId, masterId: wrong.masterId, createdAt: at(20) }); assert.deepEqual(rebound, { ok: false, code: "LINEAGE_INVALID" });
});

test("exact-lineage reads preserve durable lifecycle, accessibility, history, and source state", async () => {
  const lineage = await seed("exact-read"); const establish = request(lineage, "exact-read");
  assert.equal((await presentations.apply(access(), establish)).ok, true);
  const exact = { assetId: lineage.assetId, masterId: lineage.masterId, masterVersion: lineage.masterVersion };
  const draft = await presentations.readByExactLineage(access(), exact); assert.equal(draft.ok, true);
  assert.equal(draft.value.presentation.presentationId, establish.presentationId);
  assert.deepEqual({ assetId: draft.value.presentation.assetId, masterId: draft.value.presentation.masterId, masterVersion: draft.value.presentation.masterVersion }, exact);
  assert.equal(draft.value.presentation.state, "DRAFT"); assert.equal(draft.value.presentation.altText, establish.metadata.altText);
  assert.deepEqual(draft.value, (await presentations.read(access(), establish.presentationId)).value);
  const beforeCount = await prisma.galleryCustomerPresentationEvent.count({ where: { tenantId: tenantA, presentationId: establish.presentationId } });
  const before = structuredClone(draft.value.presentation);
  assert.deepEqual((await presentations.readByExactLineage(access(), exact)).value.presentation, before);
  assert.equal(await prisma.galleryCustomerPresentationEvent.count({ where: { tenantId: tenantA, presentationId: establish.presentationId } }), beforeCount);
  const ready = await presentations.apply(access(), { ...establish, eventId: id("exact-read-ready-event"), operationId: id("exact-read-ready-operation"), action: "MARK_READY", expectedVersion: 0, createdAt: at(11) }); assert.equal(ready.ok, true);
  assert.equal((await presentations.readByExactLineage(access(), exact)).value.presentation.state, "READY");
  const retired = await presentations.apply(access(), { ...establish, eventId: id("exact-read-retired-event"), operationId: id("exact-read-retired-operation"), action: "RETIRE", expectedVersion: 1, createdAt: at(12) }); assert.equal(retired.ok, true);
  const terminal = await presentations.readByExactLineage(access(), exact); assert.equal(terminal.value.presentation.state, "RETIRED"); assert.equal(terminal.value.history.length, 3);
});

test("exact-lineage reads fail closed for absence, mismatch, foreign tenancy, and invalid access", async () => {
  const lineage = await seed("exact-privacy"); const establish = request(lineage, "exact-privacy"); assert.equal((await presentations.apply(access(), establish)).ok, true);
  const exact = { assetId: lineage.assetId, masterId: lineage.masterId, masterVersion: lineage.masterVersion };
  assert.deepEqual(await presentations.readByExactLineage(access(), { ...exact, assetId: id("absent") }), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await presentations.readByExactLineage(access(), { ...exact, masterId: id("wrong-master") }), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await presentations.readByExactLineage(access(), { ...exact, masterVersion: 2 }), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await presentations.readByExactLineage(access(tenantB), exact), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await presentations.readByExactLineage(access(tenantA, []), exact), { ok: false, code: "FORBIDDEN" });
  const duplicate = await presentations.apply(access(), { ...establish, presentationId: id("exact-privacy-duplicate"), eventId: id("exact-privacy-duplicate-event"), operationId: id("exact-privacy-duplicate-operation"), mediaId: id("exact-privacy-duplicate-media") });
  assert.equal(duplicate.ok, false); assert.equal(await prisma.galleryCustomerPresentation.count({ where: { tenantId: tenantA, assetId: lineage.assetId, masterId: lineage.masterId, masterVersion: lineage.masterVersion } }), 1);
});

test("database constraints reject cross-lineage creation and immutable history mutation", async () => {
  const lineage = await seed("db-guards"); const other = await seed("db-other"); const establish = request(lineage, "db-guards"); assert.equal((await presentations.apply(access(), establish)).ok, true);
  await assert.rejects(prisma.galleryCustomerPresentation.create({ data: { tenantId: tenantA, id: id("bad-presentation"), mediaId: id("bad-media"), masterId: lineage.masterId, masterVersion: 1, assetId: other.assetId, state: "DRAFT", version: 0, ...informative(), createdAt: new Date(at(21)), updatedAt: new Date(at(21)) } }));
  await assert.rejects(prisma.galleryCustomerPresentationEvent.update({ where: { tenantId_id: { tenantId: tenantA, id: establish.eventId } }, data: { subjectId: id("tampered") } }));
  await assert.rejects(prisma.galleryCustomerPresentationEvent.delete({ where: { tenantId_id: { tenantId: tenantA, id: establish.eventId } } }));
});

test("deferred completeness rejects presentation establishment without its immutable event", async () => {
  const lineage = await seed("completeness-establish");
  const aggregate = customerPresentationAggregateFixture(lineage, "completeness-establish");
  const before = await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId);
  await assert.rejects(
    prisma.$transaction(async (tx) => createCustomerPresentationAggregate(tx, aggregate)),
    /requires an exact immutable event/,
  );
  assertCustomerPresentationSnapshotUnchanged(
    before,
    await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId),
  );
});

test("deferred completeness rejects a presentation transition without its event and rolls back exactly", async () => {
  const lineage = await seed("completeness-transition");
  const aggregate = customerPresentationAggregateFixture(lineage, "completeness-transition");
  assert.equal((await presentations.apply(access(), request(lineage, "completeness-transition"))).ok, true);
  const before = await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId);
  await assert.rejects(prisma.$transaction(async (tx) => advanceCustomerPresentationAggregate(tx, aggregate, {
    previousState: "DRAFT", resultingState: "READY",
    previousVersion: 0, resultingVersion: 1,
    metadata: aggregate.metadata, updatedAt: at(21),
  })), /requires an exact immutable event/);
  assertCustomerPresentationSnapshotUnchanged(
    before,
    await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId),
  );
});

test("deferred completeness rejects a missing intermediate presentation event", async () => {
  const lineage = await seed("completeness-intermediate");
  const aggregate = customerPresentationAggregateFixture(lineage, "completeness-intermediate");
  assert.equal((await presentations.apply(access(), request(lineage, "completeness-intermediate"))).ok, true);
  const before = await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId);
  await assert.rejects(prisma.$transaction(async (tx) => {
    await advanceCustomerPresentationAggregate(tx, aggregate, {
      previousState: "DRAFT", resultingState: "READY",
      previousVersion: 0, resultingVersion: 1,
      metadata: aggregate.metadata, updatedAt: at(21),
    });
    await insertCustomerPresentationEvent(tx, customerPresentationEventFixture(aggregate, "completeness-intermediate-ready", {
      action: "MARK_READY", previousState: "DRAFT", resultingState: "READY",
      previousVersion: 0, resultingVersion: 1, createdAt: at(21),
    }));
    await advanceCustomerPresentationAggregate(tx, aggregate, {
      previousState: "READY", resultingState: "RETIRED",
      previousVersion: 1, resultingVersion: 2,
      metadata: aggregate.metadata, updatedAt: at(22),
    });
  }), /requires an exact immutable event/);
  assertCustomerPresentationSnapshotUnchanged(
    before,
    await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId),
  );
});

test("deferred completeness accepts a complete multi-transition presentation transaction", async () => {
  const lineage = await seed("completeness-valid");
  const aggregate = customerPresentationAggregateFixture(lineage, "completeness-valid");
  assert.equal((await presentations.apply(access(), request(lineage, "completeness-valid"))).ok, true);
  await prisma.$transaction(async (tx) => {
    await advanceCustomerPresentationAggregate(tx, aggregate, {
      previousState: "DRAFT", resultingState: "READY",
      previousVersion: 0, resultingVersion: 1,
      metadata: aggregate.metadata, updatedAt: at(21),
    });
    await insertCustomerPresentationEvent(tx, customerPresentationEventFixture(aggregate, "completeness-valid-ready", {
      action: "MARK_READY", previousState: "DRAFT", resultingState: "READY",
      previousVersion: 0, resultingVersion: 1, createdAt: at(21),
    }));
    await advanceCustomerPresentationAggregate(tx, aggregate, {
      previousState: "READY", resultingState: "RETIRED",
      previousVersion: 1, resultingVersion: 2,
      metadata: aggregate.metadata, updatedAt: at(22),
    });
    await insertCustomerPresentationEvent(tx, customerPresentationEventFixture(aggregate, "completeness-valid-retire", {
      action: "RETIRE", previousState: "READY", resultingState: "RETIRED",
      previousVersion: 1, resultingVersion: 2, createdAt: at(22),
    }));
  });
  const after = await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId);
  assert.equal(after.aggregate.state, "RETIRED");
  assert.equal(after.aggregate.version, 2);
  assert.deepEqual(after.eventHistory.map((event) => event.resultingVersion), [0, 1, 2]);
});

test("deferred completeness rejects presentation metadata that does not match its transition", async () => {
  const lineage = await seed("completeness-metadata");
  const aggregate = customerPresentationAggregateFixture(lineage, "completeness-metadata");
  assert.equal((await presentations.apply(access(), request(lineage, "completeness-metadata"))).ok, true);
  const before = await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId);
  const changed = informative("Transition-specific metadata");
  await assert.rejects(prisma.$transaction(async (tx) => {
    await advanceCustomerPresentationAggregate(tx, aggregate, {
      previousState: "DRAFT", resultingState: "DRAFT",
      previousVersion: 0, resultingVersion: 1,
      metadata: changed, updatedAt: at(21),
    });
    await insertCustomerPresentationEvent(tx, customerPresentationEventFixture(aggregate, "completeness-metadata-event", {
      action: "UPDATE_METADATA", previousState: "DRAFT", resultingState: "DRAFT",
      previousVersion: 0, resultingVersion: 1,
      metadataSnapshot: aggregate.metadata, createdAt: at(21),
    }));
  }), /requires an exact immutable event/);
  assertCustomerPresentationSnapshotUnchanged(
    before,
    await captureCustomerPresentationSnapshot(tenantA, aggregate.presentationId),
  );
});

test("purpose-specific rights persistence does not reinterpret editor evidence", async () => {
  const lineage = await seed("rights-persistence");
  const editorRecord = { assessmentId: id("editor-assessment"), masterId: lineage.masterId, masterVersion: 1, value: assessment(lineage, "EDITOR_REUSE"), createdAt: at(22) };
  const customerRecord = { assessmentId: id("customer-assessment"), masterId: lineage.masterId, masterVersion: 1, value: assessment(lineage), createdAt: at(23) };
  assert.equal((await gallery.recordRights(access(), editorRecord)).ok, true); assert.equal((await gallery.recordRights(access(), customerRecord)).ok, true);
  const customer = await gallery.listRightsAssessments(access(), lineage.assetId, "CUSTOMER_PRESENTATION"); assert.equal(customer.ok, true); assert.deepEqual(customer.value.map((row) => row.value.purpose), ["CUSTOMER_PRESENTATION"]);
  const editor = await gallery.listRightsAssessments(access(), lineage.assetId, "EDITOR_REUSE"); assert.equal(editor.ok, true); assert.deepEqual(editor.value.map((row) => row.value.purpose), ["EDITOR_REUSE"]);
});
