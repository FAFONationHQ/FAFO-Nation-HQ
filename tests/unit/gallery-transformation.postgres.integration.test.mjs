import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaGalleryBinaryValidationRepository } from "../../lib/gallery/binary-validation.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";
import {
  canonicalizeGalleryTransformationRecipe,
  PrismaGalleryTransformationRepository,
} from "../../lib/gallery/transformation.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const storage = new PrismaGalleryStorageRepository(prisma);
const bridge = new PrismaGalleryStorageIngestionBridge(prisma);
const validations = new PrismaGalleryBinaryValidationRepository(prisma);
const transformations = new PrismaGalleryTransformationRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-transformation-" + process.pid + "-" + Date.now();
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
const bytes = Buffer.from("authoritative validated image bytes");
const checksum = "sha256:" + createHash("sha256").update(bytes).digest("hex");

const recipe = (parameters = { width: 1200, height: 1200, mode: "contain" }) => ({
  recipeVersion: "gallery-transformation-recipe/v1",
  kind: "CAPABILITY_PIPELINE",
  steps: [{ capability: "image.resize", parameters }],
});

const registration = (name, validationId, options = {}) => ({
  transformationId: options.transformationId ?? id(name + "-transformation"),
  operationId: options.operationId ?? id(name + "-operation"),
  validationId,
  recipe: options.recipe ?? recipe(),
  provenance: options.provenance ?? evidence(name + "-request", 20),
  createdAt: options.createdAt ?? time(20),
});

async function lineage(name, tenantId) {
  const designId = id(name + "-design");
  const masterId = id(name + "-master");
  const derivativeId = id(name + "-derivative");
  const versionRef = id(name + "-v1");
  assert.equal((await gallery.createDesign(access(tenantId), { tenantId, designId, createdAt: time(0) })).ok, true);
  assert.equal((await gallery.createMaster(access(tenantId), {
    tenantId, masterId, designId, nationalEditionId: id("edition-ca"), currentVersion: 0, createdAt: time(1),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(tenantId), 0, {
    tenantId, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(name + "-version", 2), createdAt: time(2),
  })).ok, true);
  assert.equal((await gallery.createDerivative(access(tenantId), {
    tenantId, derivativeId, masterId, masterVersion: 1,
    provenance: evidence(name + "-derivative", 3), createdAt: time(3),
  })).ok, true);
  return { designId, masterId, derivativeId, versionRef };
}

async function validatedInput(name, state = "VALID", tenantId = tenantA) {
  const scope = await lineage(name, tenantId);
  const storageOperationId = id(name + "-storage");
  const storageReference = id(name + "-opaque");
  assert.equal((await storage.register(access(tenantId), {
    storageOperationId,
    operationId: id(name + "-storage-operation"),
    adapterKey: "deterministic-reference",
    expected: { checksum, mimeType: "image/png", byteSize: BigInt(bytes.length) },
    declaredFilename: name + ".png",
    provenance: evidence(name + "-storage", 4),
    createdAt: time(4),
  })).ok, true);
  assert.equal((await storage.verify(access(tenantId), storageOperationId, 0, {
    storageReference,
    storageReceipt: id(name + "-receipt"),
    checksum,
    mimeType: "image/png",
    byteSize: BigInt(bytes.length),
    verifiedAt: time(6),
    evidence: evidence(name + "-verified", 6),
  })).ok, true);
  const ingestionAttemptId = id(name + "-ingestion");
  assert.equal((await bridge.bridge(access(tenantId), {
    storageOperationId,
    ingestion: {
      attemptId: ingestionAttemptId,
      operationId: id(name + "-ingestion-operation"),
      declaredFilename: name + ".png",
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
        mimeType: "image/png",
        byteSize: BigInt(bytes.length),
        storageReference,
        provenance: evidence(name + "-ingestion", 7),
        createdAt: time(7),
      },
    },
  })).ok, true);
  const validationId = id(name + "-validation");
  assert.equal((await validations.register(access(tenantId), {
    validationId,
    operationId: id(name + "-validation-operation"),
    ingestionAttemptId,
    validatorVersion: "png-container-v1",
    provenance: evidence(name + "-validation", 8),
    createdAt: time(8),
  })).ok, true);
  if (state !== "PENDING") {
    const terminal = {
      state,
      resultEvidence: {
        acquisition: evidence(name + "-acquisition", 9),
        validatorVersion: "png-container-v1",
        validatedAt: time(10),
        reason: id(name + "-" + state.toLowerCase()),
      },
      completedAt: time(10),
      ...(state === "VALID" ? {
        observedChecksum: checksum,
        observedByteCount: BigInt(bytes.length),
        detectedFormat: "PNG",
        structuralFacts: {
          format: "PNG", width: 1, height: 1, bitDepth: 8, colorModel: "TRUECOLOR_ALPHA",
          formatSupportsAlpha: true, containsAlphaChannel: true,
          transparencyMetadataPresent: false, pixelsUseTransparency: "UNKNOWN",
          orientationMetadataPresent: false, structuralCompleteness: "CONTAINER_COMPLETE",
        },
      } : {}),
      ...(["INVALID", "UNSUPPORTED", "UNKNOWN"].includes(state) ? {
        observedChecksum: checksum,
        observedByteCount: BigInt(bytes.length),
        failureCode: id(state.toLowerCase()),
      } : {}),
      ...(state === "UNSUPPORTED" ? { detectedFormat: "JPEG" } : {}),
      ...(["INDETERMINATE", "FAILED"].includes(state) ? { failureCode: id(state.toLowerCase()) } : {}),
    };
    assert.equal((await validations.finalize(access(tenantId), validationId, terminal)).ok, true);
  }
  return validationId;
}

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("canonical recipe sorting preserves array order and fingerprints only material recipe meaning", () => {
  const left = canonicalizeGalleryTransformationRecipe(recipe({ width: 1200, nested: { b: 2, a: 1 }, flags: ["a", "b"] }));
  const right = canonicalizeGalleryTransformationRecipe(recipe({ flags: ["a", "b"], nested: { a: 1, b: 2 }, width: 1200 }));
  assert.ok(left && right);
  assert.equal(left.canonicalJson, right.canonicalJson);
  assert.equal(left.recipeFingerprint, right.recipeFingerprint);
  assert.notEqual(left.recipeFingerprint,
    canonicalizeGalleryTransformationRecipe(recipe({ flags: ["b", "a"], nested: { a: 1, b: 2 }, width: 1200 })).recipeFingerprint);
  assert.notEqual(left.recipeFingerprint,
    canonicalizeGalleryTransformationRecipe(recipe({ width: 1201, nested: { b: 2, a: 1 }, flags: ["a", "b"] })).recipeFingerprint);
  assert.equal(Object.isFrozen(left.recipe.steps[0].parameters.nested), true);
});

test("recipe boundary rejects unsupported values and executable, path, URL, or credential semantics", () => {
  const invalid = [
    recipe({ value: undefined }), recipe({ value: Number.NaN }), recipe({ value: Number.POSITIVE_INFINITY }),
    recipe({ value: () => 1 }), recipe({ value: 1n }), recipe({ value: new Date() }),
    recipe({ script: "resize" }), recipe({ credential: "abc" }), recipe({ value: "https://remote.example/x" }),
    recipe({ value: "../secret" }), recipe({ value: "C:\\secret" }), recipe({ value: "folder/input.png" }),
    recipe({ value: "folder\\input.png" }), recipe({ value: "ok; rm all" }),
    { ...recipe(), steps: [{ capability: "shell.execute", parameters: {} }] },
  ];
  const cyclic = {}; cyclic.self = cyclic; invalid.push(recipe(cyclic));
  for (const candidate of invalid) assert.equal(canonicalizeGalleryTransformationRecipe(candidate), undefined);
  let getterRan = false;
  const getter = {}; Object.defineProperty(getter, "value", { enumerable: true, get() { getterRan = true; return 1; } });
  assert.equal(canonicalizeGalleryTransformationRecipe(recipe(getter)), undefined);
  assert.equal(getterRan, false);
  let topGetterRan = false;
  const topGetter = {};
  Object.defineProperty(topGetter, "recipeVersion", {
    enumerable: true, get() { topGetterRan = true; return "gallery-transformation-recipe/v1"; },
  });
  Object.defineProperties(topGetter, {
    kind: { enumerable: true, value: "CAPABILITY_PIPELINE" },
    steps: { enumerable: true, value: recipe().steps },
  });
  assert.equal(canonicalizeGalleryTransformationRecipe(topGetter), undefined);
  assert.equal(topGetterRan, false);
});

test("VALID persisted evidence creates one immutable REGISTERED operation without downstream authority", async () => {
  const validationId = await validatedInput("register-valid");
  const before = {
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  };
  const result = await transformations.register(access(), registration("register-valid", validationId));
  assert.equal(result.ok, true);
  assert.equal(result.replayed, false);
  assert.equal(result.value.state, "REGISTERED");
  assert.equal(result.value.version, 0);
  assert.equal(result.value.validationId, validationId);
  assert.equal(result.value.recipeFingerprint.length, 64);
  assert.deepEqual({
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  }, before);
});

test("all non-VALID persisted validation truth fails closed", async () => {
  for (const state of ["PENDING", "INVALID", "UNSUPPORTED", "UNKNOWN", "INDETERMINATE", "FAILED"]) {
    const name = "gate-" + state.toLowerCase();
    const validationId = await validatedInput(name, state);
    assert.deepEqual(await transformations.register(access(), registration(name, validationId)), {
      ok: false, code: "AUTHORITATIVE_INPUT_INVALID",
    });
  }
});

test("response-loss replay survives repository restart and changed material conflicts", async () => {
  const validationId = await validatedInput("replay");
  const request = registration("replay", validationId);
  const first = await transformations.register(access(), request);
  const replay = await new PrismaGalleryTransformationRepository(prisma).register(access(), {
    ...request,
    recipe: recipe({ height: 1200, mode: "contain", width: 1200 }),
  });
  assert.equal(first.ok, true);
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.value.transformationId, first.value.transformationId);
  assert.deepEqual(await transformations.register(access(), {
    ...request, recipe: recipe({ width: 800, height: 800, mode: "contain" }),
  }), { ok: false, code: "IDEMPOTENCY_CONFLICT" });
});

test("concurrent identical and competing registrations preserve one authoritative operation", async () => {
  const second = new PrismaClient();
  try {
    const validationId = await validatedInput("race-identical");
    const request = registration("race-identical", validationId);
    const peer = new PrismaGalleryTransformationRepository(second);
    const identical = await Promise.all([
      transformations.register(access(), request), peer.register(access(), request),
    ]);
    assert.equal(identical.every((result) => result.ok), true);
    assert.equal(identical.filter((result) => result.replayed).length, 1);
    assert.equal(await prisma.galleryTransformationOperation.count({
      where: { tenantId: tenantA, operationId: request.operationId },
    }), 1);

    const competingValidation = await validatedInput("race-competing");
    const operationId = id("race-competing-operation");
    const competing = await Promise.all([
      transformations.register(access(), registration("race-competing-a", competingValidation, { operationId })),
      peer.register(access(), registration("race-competing-b", competingValidation, {
        operationId, recipe: recipe({ width: 700, height: 700, mode: "contain" }),
      })),
    ]);
    assert.equal(competing.filter((result) => result.ok).length, 1);
    assert.equal(competing.filter((result) => !result.ok && result.code === "IDEMPOTENCY_CONFLICT").length, 1);
  } finally {
    await second.$disconnect();
  }
});

test("tenant isolation prevents read, inference, and cross-tenant validated-input use", async () => {
  const validationId = await validatedInput("tenant-b", "VALID", tenantB);
  const created = await transformations.register(access(tenantB), registration("tenant-b", validationId));
  assert.equal(created.ok, true);
  assert.deepEqual(await transformations.get(access(), created.value.transformationId), { ok: false, code: "NOT_FOUND" });
  assert.deepEqual(await transformations.register(access(), registration("tenant-cross", validationId)), {
    ok: false, code: "NOT_FOUND",
  });
  const sameIds = registration("tenant-b", validationId);
  const tenantBReplay = await transformations.register(access(tenantB), sameIds);
  assert.equal(tenantBReplay.ok, true);
});

test("CAS compare-and-read reports stale versions and no Shift 4 lifecycle transition exists", async () => {
  const validationId = await validatedInput("cas");
  const created = await transformations.register(access(), registration("cas", validationId));
  assert.equal((await transformations.compareAndRead(access(), created.value.transformationId, 0)).ok, true);
  assert.deepEqual(await transformations.compareAndRead(access(), created.value.transformationId, 1), {
    ok: false, code: "STALE_STATE", expectedVersion: 1, actualVersion: 0,
  });
});

test("database rejects invalid-input insertion, identity or recipe mutation, lifecycle claims, and deletion", async () => {
  const validId = await validatedInput("sql-valid");
  const pendingId = await validatedInput("sql-pending", "PENDING");
  const created = await transformations.register(access(), registration("sql-valid", validId));
  const rowId = created.value.transformationId;
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationOperation" SET "canonicalRecipe" = '{"recipeVersion":"gallery-transformation-recipe/v1","kind":"CAPABILITY_PIPELINE","steps":[{"capability":"image.resize","parameters":{"width":1}}]}'::jsonb WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, rowId,
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationOperation" SET "state" = 'SUCCEEDED', "version" = 1 WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, rowId,
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    `UPDATE "GalleryTransformationOperation" SET "operationId" = $3 WHERE "tenantId" = $1 AND "id" = $2`,
    tenantA, rowId, id("mutated-operation"),
  ));
  await assert.rejects(prisma.$executeRawUnsafe(
    `DELETE FROM "GalleryTransformationOperation" WHERE "tenantId" = $1 AND "id" = $2`, tenantA, rowId,
  ));
  const canonical = canonicalizeGalleryTransformationRecipe(recipe());
  await assert.rejects(prisma.$executeRawUnsafe(
    `INSERT INTO "GalleryTransformationOperation" ("tenantId","id","operationId","requestFingerprint","validationId","recipeVersion","recipeFingerprint","canonicalRecipe","state","version","provenance","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'REGISTERED',0,$9::jsonb,$10::timestamp,$10::timestamp)`,
    tenantA, id("sql-invalid-row"), id("sql-invalid-operation"), "a".repeat(64), pendingId,
    canonical.recipeVersion, canonical.recipeFingerprint, canonical.canonicalJson,
    JSON.stringify(evidence("sql-invalid", 20)), time(20),
  ));
});

test("injected failure after create rolls back the entire registration transaction", async () => {
  const validationId = await validatedInput("rollback");
  const request = registration("rollback", validationId);
  const failingClient = prisma.$extends({
    query: { galleryTransformationOperation: { async create({ args, query }) {
      await query(args);
      throw new Error("injected-after-create");
    } } },
  });
  const failing = new PrismaGalleryTransformationRepository(failingClient);
  assert.deepEqual(await failing.register(access(), request), { ok: false, code: "PERSISTENCE_FAILURE" });
  assert.equal(await prisma.galleryTransformationOperation.count({
    where: { tenantId: tenantA, id: request.transformationId },
  }), 0);
});
