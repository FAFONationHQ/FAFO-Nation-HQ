import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  DeterministicGalleryBinaryAcquisitionPort,
  GalleryBinaryValidationService,
  PrismaGalleryBinaryValidationRepository,
} from "../../lib/gallery/binary-validation.ts";
import {
  DeterministicGalleryDurableStorageAdapter,
  GalleryTransformationOutputStorageService,
} from "../../lib/gallery/durable-storage.ts";
import { PrismaGalleryIngestionRepository } from "../../lib/gallery/ingestion.ts";
import { PrismaGalleryRepository } from "../../lib/gallery/prisma-repository.ts";
import { GalleryRetrievalService } from "../../lib/gallery/retrieval.ts";
import { galleryQualificationCoverageKey } from "../../lib/gallery/repository.ts";
import { PrismaGalleryStorageIngestionBridge } from "../../lib/gallery/storage-ingestion-bridge.ts";
import { PrismaGalleryStorageRepository } from "../../lib/gallery/storage.ts";
import {
  GalleryTransformationDerivativeService,
  PrismaGalleryTransformationDerivativeRepository,
} from "../../lib/gallery/transformation-derivative.ts";
import {
  GalleryTransformationExecutionService,
  PrismaGalleryTransformationExecutionRepository,
  SharpGalleryTransformationEngine,
} from "../../lib/gallery/transformation-execution.ts";
import { PrismaGalleryTransformationRepository } from "../../lib/gallery/transformation.ts";

const prisma = new PrismaClient();
const gallery = new PrismaGalleryRepository(prisma);
const retrieval = new GalleryRetrievalService(prisma, gallery);
const storage = new PrismaGalleryStorageRepository(prisma);
const bridge = new PrismaGalleryStorageIngestionBridge(prisma);
const ingestion = new PrismaGalleryIngestionRepository(prisma);
const validations = new PrismaGalleryBinaryValidationRepository(prisma);
const validationService = new GalleryBinaryValidationService(validations, () => time(24));
const transformations = new PrismaGalleryTransformationRepository(prisma);
const executions = new PrismaGalleryTransformationExecutionRepository(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = "gallery-retrieval-" + process.pid + "-" + Date.now();
const id = (name) => prefix + "-" + name;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const operator = id("operator");
const editionCa = id("edition-ca");
const editionUs = id("edition-us");
const adapterKey = "opaque-retrieval-storage-v1";
const access = (tenantId = tenantA, permissions = ["custom-shop.operate"]) => ({
  tenantId,
  authorization: { subjectId: operator, permissions },
});
const time = (minute) => "2026-09-08T06:" + String(minute).padStart(2, "0") + ":00.000Z";
const evidence = (name, minute = 0) => ({
  evidenceReference: id("evidence-" + name),
  authorityReference: id("authority-" + name),
  recordedAt: time(minute),
});
const sha256 = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");
const product = {
  catalogProductId: id("product-current"),
  variantId: id("variant-current"),
  nationalEditionId: editionCa,
  productionConfigurationId: id("configuration-current"),
  productionMethodId: id("method-dtg"),
  productionSurfaceId: id("surface-front"),
};

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();
const crc32 = (value) => {
  let crc = 0xffffffff;
  for (const byte of value) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};
const pngChunk = (name, data) => {
  const type = Buffer.from(name, "ascii");
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  type.copy(result, 4);
  Buffer.from(data).copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([type, Buffer.from(data)])), 8 + data.length);
  return result;
};
const png = () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 128]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

let scope;

async function seedMaster(masterId, designId, nationalEditionId, versionRef, minute) {
  assert.equal((await gallery.createMaster(access(), {
    tenantId: tenantA, masterId, designId, nationalEditionId, currentVersion: 0, createdAt: time(minute),
  })).ok, true);
  assert.equal((await gallery.createMasterVersion(access(), 0, {
    tenantId: tenantA, masterId, version: 1, versionRef, lifecycle: "ACTIVE",
    provenance: evidence(masterId + "-v1", minute + 1), createdAt: time(minute + 1),
  })).ok, true);
}

async function seed() {
  const designId = id("design-main");
  const masterA = id("master-a");
  const masterB = id("master-b");
  const masterC = id("master-c");
  const versionA1 = id("master-a-v1");
  const versionA2 = id("master-a-v2");
  assert.equal((await gallery.createDesign(access(), { tenantId: tenantA, designId, createdAt: time(0) })).ok, true);
  await seedMaster(masterA, designId, editionCa, versionA1, 1);
  await seedMaster(masterB, designId, editionCa, id("master-b-v1"), 3);
  await seedMaster(masterC, designId, editionUs, id("master-c-v1"), 5);

  const sourceBytes = png();
  const sourceDerivativeId = id("master-a-source-derivative");
  const sourceAssetId = id("master-a-source-asset");
  assert.equal((await gallery.createDerivative(access(), {
    tenantId: tenantA, derivativeId: sourceDerivativeId, masterId: masterA, masterVersion: 1,
    provenance: evidence("source-derivative", 7), createdAt: time(7),
  })).ok, true);
  const sourceStorageId = id("source-storage");
  const sourceStorageReference = id("source-storage-reference");
  const sourceChecksum = sha256(sourceBytes);
  assert.equal((await storage.register(access(), {
    storageOperationId: sourceStorageId,
    operationId: id("source-storage-operation"),
    adapterKey: "opaque-source-storage-v1",
    expected: { checksum: sourceChecksum, mimeType: "image/png", byteSize: BigInt(sourceBytes.length) },
    declaredFilename: "source.png",
    provenance: evidence("source-storage", 8), createdAt: time(8),
  })).ok, true);
  assert.equal((await storage.verify(access(), sourceStorageId, 0, {
    storageReference: sourceStorageReference,
    storageReceipt: id("source-storage-receipt"),
    checksum: sourceChecksum,
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    verifiedAt: time(9),
    evidence: evidence("source-storage-verified", 9),
  })).ok, true);
  const sourceIngestionId = id("source-ingestion");
  assert.equal((await bridge.bridge(access(), {
    storageOperationId: sourceStorageId,
    ingestion: {
      attemptId: sourceIngestionId,
      operationId: id("source-ingestion-operation"),
      declaredFilename: "source.png",
      createdAt: time(10),
      asset: {
        tenantId: tenantA,
        identity: { designId, nationalEditionId: editionCa, productionMasterId: masterA,
          productionMasterVersion: versionA1, derivativeId: sourceDerivativeId, assetId: sourceAssetId },
        masterVersion: 1,
        role: "METHOD_DERIVATIVE",
        checksum: sourceChecksum,
        mimeType: "image/png",
        byteSize: BigInt(sourceBytes.length),
        storageReference: sourceStorageReference,
        provenance: evidence("source-ingestion", 10),
        createdAt: time(10),
      },
    },
  })).ok, true);
  const sourceAcquisition = new DeterministicGalleryBinaryAcquisitionPort();
  sourceAcquisition.recordBytes(
    { tenantId: tenantA, adapterKey: "opaque-source-storage-v1", storageReference: sourceStorageReference },
    [sourceBytes], evidence("source-read", 11),
  );
  const sourceValidationId = id("source-validation");
  const sourceValidation = await validationService.validate(access(), {
    validationId: sourceValidationId,
    operationId: id("source-validation-operation"),
    ingestionAttemptId: sourceIngestionId,
    validatorVersion: "png-container-v1",
    provenance: evidence("source-validation", 11),
    createdAt: time(11),
  }, sourceAcquisition);
  assert.equal(sourceValidation.ok, true);
  assert.equal(sourceValidation.value.state, "VALID");
  assert.equal((await ingestion.startProcessing(access(), sourceIngestionId, 0, time(12))).ok, true);
  assert.equal((await ingestion.complete(access(), sourceIngestionId, 1, {
    storageReference: sourceStorageReference,
    checksum: sourceChecksum,
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    validatedAt: time(13),
    evidence: evidence("source-complete", 13),
  }, time(13))).ok, true);

  const transformationId = id("transformation");
  assert.equal((await transformations.register(access(), {
    transformationId,
    operationId: id("transformation-operation"),
    validationId: sourceValidationId,
    recipe: { recipeVersion: "gallery-transformation-recipe/v1", kind: "CAPABILITY_PIPELINE",
      steps: [{ capability: "image.resize", parameters: { width: 32, height: 32, mode: "contain" } }] },
    provenance: evidence("transformation", 14), createdAt: time(14),
  })).ok, true);
  const executionSource = new DeterministicGalleryBinaryAcquisitionPort();
  executionSource.recordBytes(
    { tenantId: tenantA, adapterKey: "opaque-source-storage-v1", storageReference: sourceStorageReference },
    [sourceBytes], evidence("execution-read", 15),
  );
  const executionId = id("execution");
  const executed = await new GalleryTransformationExecutionService(
    executions, new SharpGalleryTransformationEngine(), () => time(16),
  ).execute(access(), {
    executionId,
    operationId: id("execution-operation"),
    transformationId,
    expectedTransformationVersion: 0,
    provenance: evidence("execution", 15),
    createdAt: time(15),
  }, executionSource);
  assert.equal(executed.ok, true);
  const outputAdapter = new DeterministicGalleryDurableStorageAdapter(adapterKey);
  const outputStorageOperationId = id("output-storage");
  const stored = await new GalleryTransformationOutputStorageService(
    executions, storage, () => time(17),
  ).store(access(), {
    storageOperationId: outputStorageOperationId,
    operationId: id("output-storage-operation"),
    executionId,
    adapterKey,
    provenance: evidence("output-storage", 16),
    createdAt: time(16),
  }, executed.outputBytes, outputAdapter);
  assert.equal(stored.ok, true);
  const outputDerivativeId = id("output-derivative");
  const outputAssetId = id("output-asset");
  const registration = await new GalleryTransformationDerivativeService(
    new PrismaGalleryTransformationDerivativeRepository(prisma), bridge, validationService, () => time(19),
  ).execute(access(), {
    registrationId: id("output-registration"),
    operationId: id("output-registration-operation"),
    transformationId,
    executionId,
    expectedExecutionVersion: 1,
    sourceAssetId,
    expectedSourceMasterVersion: 1,
    outputStorageOperationId,
    outputIngestionAttemptId: id("output-ingestion"),
    outputIngestionOperationId: id("output-ingestion-operation"),
    outputValidationId: id("output-validation"),
    outputValidationOperationId: id("output-validation-operation"),
    expectedOutputValidationVersion: 1,
    validatorVersion: "png-container-v1",
    derivativeId: outputDerivativeId,
    assetId: outputAssetId,
    provenance: evidence("output-registration", 18),
    createdAt: time(18),
  }, outputAdapter);
  assert.equal(registration.ok, true);

  assert.equal((await gallery.createMasterVersion(access(), 1, {
    tenantId: tenantA, masterId: masterA, version: 2, versionRef: versionA2, lifecycle: "ACTIVE",
    provenance: evidence("master-a-v2", 20), createdAt: time(20),
  })).ok, true);
  const currentDerivativeId = id("current-derivative");
  const currentAssetId = id("current-asset");
  assert.equal((await gallery.createDerivative(access(), {
    tenantId: tenantA, derivativeId: currentDerivativeId, masterId: masterA, masterVersion: 2,
    provenance: evidence("current-derivative", 21), createdAt: time(21),
  })).ok, true);
  const currentIdentity = {
    designId, nationalEditionId: editionCa, productionMasterId: masterA,
    productionMasterVersion: versionA2, derivativeId: currentDerivativeId, assetId: currentAssetId,
  };
  assert.equal((await gallery.registerAsset(access(), {
    tenantId: tenantA,
    identity: currentIdentity,
    masterVersion: 2,
    role: "METHOD_DERIVATIVE",
    checksum: sha256(sourceBytes),
    mimeType: "image/png",
    byteSize: BigInt(sourceBytes.length),
    storageReference: id("current-storage-reference"),
    provenance: evidence("current-asset", 22),
    createdAt: time(22),
  })).ok, true);
  const rights = {
    tenantId: tenantA,
    identity: currentIdentity,
    contractVersion: "NRDC-RIGHTS-1",
    purpose: "EDITOR_REUSE",
    usageDecision: "ALLOW",
    restrictionCodes: [],
    requiredConsentPurposes: [],
    consent: [],
    provenance: evidence("current-rights", 23), decisionReasons: ["POLICY_DECISION"],
    decisionAuthorityReference: "rights-authority", decisionVersion: 1,
  };
  assert.equal((await gallery.recordRights(access(), {
    assessmentId: id("current-rights-record"), masterId: masterA, masterVersion: 2,
    value: rights, createdAt: time(23),
  })).ok, true);
  const qualification = {
    tenantId: tenantA,
    identity: currentIdentity,
    product,
    status: "UNKNOWN",
    provenance: evidence("current-qualification", 24),
  };
  assert.equal((await gallery.recordQualification(access(), {
    qualificationId: id("current-qualification-record"), masterId: masterA, masterVersion: 2,
    coverageKey: galleryQualificationCoverageKey(currentIdentity, product),
    value: qualification, createdAt: time(24),
  })).ok, true);

  const foreignDesignId = id("foreign-design");
  assert.equal((await gallery.createDesign(access(tenantB), {
    tenantId: tenantB, designId: foreignDesignId, createdAt: time(0),
  })).ok, true);

  return {
    designId, masterA, masterB, masterC, versionA1, versionA2,
    sourceDerivativeId, sourceAssetId, outputDerivativeId, outputAssetId,
    currentDerivativeId, currentAssetId, currentIdentity, foreignDesignId,
  };
}

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
  scope = await seed();
});
afterAll(async () => { await prisma.$disconnect(); });

test("design retrieval is exact, tenant-scoped, and non-disclosing", async () => {
  const local = await retrieval.getDesign(access(), scope.designId);
  const crossTenant = await retrieval.getDesign(access(tenantB), scope.designId);
  const foreignId = await retrieval.getDesign(access(), scope.foreignDesignId);
  assert.equal(local.ok, true);
  assert.equal(local.value.designId, scope.designId);
  assert.deepEqual([crossTenant.code, foreignId.code], ["NOT_FOUND", "NOT_FOUND"]);
});

test("exact national edition retrieval excludes another edition", async () => {
  const result = await retrieval.getDesignEdition(access(), scope.designId, editionCa);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.masters.items.map((master) => master.masterId), [scope.masterA, scope.masterB]);
  assert.equal(result.value.masters.items.some((master) => master.masterId === scope.masterC), false);
  assert.equal((await retrieval.getDesignEdition(access(), scope.designId, id("edition-missing"))).code, "NOT_FOUND");
});

test("bounded pagination is deterministic and never collapses distinct masters", async () => {
  const first = await retrieval.getDesignEdition(access(), scope.designId, editionCa, { limit: 1 });
  const second = await retrieval.getDesignEdition(access(), scope.designId, editionCa, {
    limit: 1, afterId: first.value.masters.nextAfterId,
  });
  assert.deepEqual(first.value.masters.items.map((master) => master.masterId), [scope.masterA]);
  assert.deepEqual(second.value.masters.items.map((master) => master.masterId), [scope.masterB]);
  assert.equal((await retrieval.getDesignEdition(access(), scope.designId, editionCa, { limit: 101 })).code,
    "INVALID_REQUEST");
});

test("exact master retrieval preserves edition identity", async () => {
  const master = await retrieval.getMaster(access(), scope.masterC);
  assert.equal(master.ok, true);
  assert.equal(master.value.designId, scope.designId);
  assert.equal(master.value.nationalEditionId, editionUs);
});

test("current and exact historical version selections remain distinct", async () => {
  const current = await retrieval.getMasterVersion(access(), scope.masterA, { kind: "CURRENT" });
  const historical = await retrieval.getMasterVersion(access(), scope.masterA, { kind: "EXACT", version: 1 });
  assert.equal(current.value.version.versionRef, scope.versionA2);
  assert.equal(current.value.temporalStatus, "CURRENT");
  assert.equal(historical.value.version.versionRef, scope.versionA1);
  assert.equal(historical.value.version.lifecycle, "SUPERSEDED");
  assert.equal(historical.value.temporalStatus, "HISTORICAL");
});

test("missing exact historical version never falls back to current", async () => {
  const missing = await retrieval.getMasterVersion(access(), scope.masterA, { kind: "EXACT", version: 99 });
  const malformed = await retrieval.getMasterVersion(access(), scope.masterA, { kind: "LATEST" });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "NOT_FOUND");
  assert.equal(malformed.code, "INVALID_REQUEST");
});

test("derivative listing is bound to exact master version and ordered by identity", async () => {
  const historical = await retrieval.listDerivatives(access(), scope.masterA, 1, { limit: 10 });
  const current = await retrieval.listDerivatives(access(), scope.masterA, 2, { limit: 10 });
  assert.equal(historical.ok, true);
  assert.deepEqual(historical.value.items.map((item) => item.derivativeId).sort(),
    [scope.outputDerivativeId, scope.sourceDerivativeId].sort());
  assert.deepEqual(current.value.items.map((item) => item.derivativeId), [scope.currentDerivativeId]);
});

test("5C derivative retrieval preserves transformation and storage-backed provenance", async () => {
  const result = await retrieval.getDerivative(access(), scope.outputDerivativeId);
  assert.equal(result.ok, true);
  assert.equal(result.value.temporalStatus, "HISTORICAL");
  assert.equal(result.value.version.version, 1);
  assert.equal(result.value.assets.items[0].identity.assetId, scope.outputAssetId);
  assert.equal(result.value.transformation.sourceAssetId, scope.sourceAssetId);
  assert.equal(result.value.transformation.outputMimeType, "image/png");
  assert.match(result.value.transformation.outputStorageReference, /^gallery-object-v1:[0-9a-f]{64}$/);
});

test("ordinary derivative never receives fabricated transformation provenance", async () => {
  const result = await retrieval.getDerivative(access(), scope.currentDerivativeId);
  assert.equal(result.ok, true);
  assert.equal(result.value.temporalStatus, "CURRENT");
  assert.equal(result.value.transformation, undefined);
});

test("rights, UNKNOWN qualification, and editor eligibility remain separate exact truth", async () => {
  const result = await retrieval.getAssetAuthority(access(), scope.currentAssetId, product);
  assert.equal(result.ok, true);
  assert.equal(result.value.rights.value.usageDecision, "ALLOW");
  assert.equal(result.value.qualification.value.status, "UNKNOWN");
  assert.equal(result.value.eligibility.decision.status, "REVIEW_REQUIRED");
  assert.equal(result.value.eligibility.decision.eligible, false);
  assert.ok(result.value.eligibility.decision.reasons.includes("QUALIFICATION_UNKNOWN"));
  assert.deepEqual(result.value.authorityBoundaries, {
    publication: "NOT_PUBLISHED_NO_AUTHORITY",
    storefrontAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL",
    commerceAvailability: "NOT_ESTABLISHED_BY_RETRIEVAL",
  });
});

test("missing rights and qualification do not inflate historical derivative authority", async () => {
  const result = await retrieval.getAssetAuthority(access(), scope.outputAssetId, product);
  assert.equal(result.ok, true);
  assert.equal(result.value.rights, undefined);
  assert.equal(result.value.qualification, undefined);
  assert.equal(result.value.eligibility.decision.eligible, false);
  assert.ok(result.value.eligibility.decision.reasons.includes("MASTER_SUPERSEDED"));
  assert.ok(result.value.eligibility.decision.reasons.includes("RIGHTS_MISSING"));
});

test("wrong tenant, malformed IDs, and missing identities fail closed", async () => {
  const wrongTenant = await retrieval.getDerivative(access(tenantB), scope.outputDerivativeId);
  const malformed = await retrieval.getDerivative(access(), "../provider/object");
  const missing = await retrieval.getDerivative(access(), id("missing-derivative"));
  const forbidden = await retrieval.getDesign(access(tenantA, []), scope.designId);
  assert.deepEqual([wrongTenant.code, malformed.code, missing.code, forbidden.code],
    ["NOT_FOUND", "INVALID_REQUEST", "NOT_FOUND", "FORBIDDEN"]);
});

test("repeated reads are deterministic and observational", async () => {
  const before = {
    designs: await prisma.galleryDesign.count({ where: { tenantId: tenantA } }),
    masters: await prisma.galleryProductionMaster.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  };
  const first = await retrieval.getDerivative(access(), scope.outputDerivativeId);
  const second = await retrieval.getDerivative(access(), scope.outputDerivativeId);
  assert.deepEqual(second, first);
  assert.deepEqual({
    designs: await prisma.galleryDesign.count({ where: { tenantId: tenantA } }),
    masters: await prisma.galleryProductionMaster.count({ where: { tenantId: tenantA } }),
    derivatives: await prisma.galleryDerivative.count({ where: { tenantId: tenantA } }),
    assets: await prisma.galleryAsset.count({ where: { tenantId: tenantA } }),
    rights: await prisma.galleryRightsAssessment.count({ where: { tenantId: tenantA } }),
    qualifications: await prisma.galleryQualification.count({ where: { tenantId: tenantA } }),
  }, before);
});

test("retrieval source is provider-neutral and exposes no arbitrary storage lookup", async () => {
  const source = await readFile(new URL("../../lib/gallery/retrieval.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /cloudflare|\br2\b|s3client|@aws-sdk|keyFor/i);
  assert.doesNotMatch(source, /getByStorage|findByStorage|publicUrl|signedUrl/i);
});

test("retrieval adds no public or customer delivery contract", async () => {
  const result = await retrieval.getAssetAuthority(access(), scope.currentAssetId);
  assert.equal(result.ok, true);
  assert.equal(result.value.eligibility, undefined);
  assert.deepEqual(result.value.publication, {
    established: false,
    state: "NOT_PUBLISHED",
    history: [],
  });
  assert.equal("publicUrl" in result.value, false);
  assert.equal("signedUrl" in result.value, false);
  assert.equal("providerKey" in result.value, false);
});
