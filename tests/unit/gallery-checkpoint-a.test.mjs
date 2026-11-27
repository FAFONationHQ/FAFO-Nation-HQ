import assert from "node:assert/strict";
import { test } from "vitest";
import { galleryAssetRecordIsStructurallyValid } from "../../lib/gallery/repository.ts";

const record = (assetId, checksum = "sha256:abcdef") => ({ tenantId: "tenant-1", masterVersion: 1,
  identity: { designId: "design-1", nationalEditionId: "edition-ca", productionMasterId: "master-ca",
    productionMasterVersion: "v1", derivativeId: "derivative-1", assetId }, role: "METHOD_DERIVATIVE",
  checksum, mimeType: "image/png", byteSize: 42n, storageReference: "opaque-ref-1",
  provenance: { evidenceReference: "evidence-1", authorityReference: "authority-1", recordedAt: "2026-09-07T00:00:00Z" },
  createdAt: "2026-09-07T00:00:00Z" });

test("logical assets remain distinct when checksum bytes match", () => {
  const left = record("asset-ca"); const right = record("asset-us");
  right.identity.nationalEditionId = "edition-us"; right.identity.productionMasterId = "master-us";
  assert.equal(galleryAssetRecordIsStructurallyValid(left), true);
  assert.equal(galleryAssetRecordIsStructurallyValid(right), true);
  assert.equal(left.checksum, right.checksum); assert.notEqual(left.identity.assetId, right.identity.assetId);
});

test("design, master, version, derivative and asset identities cannot collapse", () => {
  for (const key of ["productionMasterId", "derivativeId", "assetId"]) {
    const value = record("asset-1"); value.identity[key] = "master-ca";
    assert.equal(galleryAssetRecordIsStructurallyValid(value), key === "productionMasterId");
  }
});

test("asset metadata requires opaque identity, integrity, MIME and positive size", () => {
  for (const change of [{ checksum: "no-algorithm" }, { mimeType: "png" }, { byteSize: 0n },
    { storageReference: "local/path.png" }]) assert.equal(galleryAssetRecordIsStructurallyValid({ ...record("asset-1"), ...change }), false);
});

test("method derivative role requires derivative lineage", () => {
  const value = record("asset-1"); delete value.identity.derivativeId;
  assert.equal(galleryAssetRecordIsStructurallyValid(value), false);
});
