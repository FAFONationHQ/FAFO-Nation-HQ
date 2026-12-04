import assert from "node:assert/strict";
import { test } from "vitest";

import {
  fingerprintGalleryAssetAuthorityBindingRequest,
  galleryAssetAuthorityBindingActionIsValid,
  galleryAssetAuthorityBindingEvidenceIsValid,
  galleryAssetAuthorityBindingIdentityIsValid,
  galleryAssetAuthorityBindingLineageIsValid,
  galleryAssetAuthorityBindingOperationIdentityIsValid,
  galleryAssetAuthorityBindingRequestIsStructurallyValid,
  galleryAssetAuthorityBindingStateIsValid,
  galleryAssetAuthorityBindingVersionIsValid,
  serializeGalleryAssetAuthorityBindingRequest,
} from "../../lib/gallery/asset-authority-binding.ts";
import {
  invalidIdentifierVectors,
  validEvidenceVector,
  validIdentifierVectors,
} from "../fixtures/authority-evidence-vectors.mjs";

const identity = Object.freeze({ tenantId: validIdentifierVectors[0], bindingId: validIdentifierVectors[3] });
const lineage = Object.freeze({ masterId: "master:1", masterVersion: 1, assetId: "asset:1" });
const request = Object.freeze({
  bindingId: identity.bindingId,
  eventId: "event:1",
  operationId: "operation:1",
  ...lineage,
  expectedVersion: 0,
  action: "ESTABLISH",
  provenance: validEvidenceVector,
  createdAt: "2026-09-13T12:00:01.000Z",
});

test("identifier-backed binding, operation, and tenant-qualified identities use the certified shape", () => {
  assert.equal(galleryAssetAuthorityBindingIdentityIsValid(identity), true);
  assert.equal(galleryAssetAuthorityBindingOperationIdentityIsValid(request.operationId), true);
  for (const invalid of invalidIdentifierVectors) {
    assert.equal(galleryAssetAuthorityBindingIdentityIsValid({ ...identity, tenantId: invalid }), false);
    assert.equal(galleryAssetAuthorityBindingIdentityIsValid({ ...identity, bindingId: invalid }), false);
    assert.equal(galleryAssetAuthorityBindingOperationIdentityIsValid(invalid), false);
  }
  assert.equal(galleryAssetAuthorityBindingIdentityIsValid(null), false);
  assert.equal(galleryAssetAuthorityBindingIdentityIsValid({ tenantId: identity.tenantId }), false);
});

test("exact lineage requires valid master and asset identities plus a positive safe master version", () => {
  assert.equal(galleryAssetAuthorityBindingLineageIsValid(lineage), true);
  for (const masterVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1", null]) {
    assert.equal(galleryAssetAuthorityBindingLineageIsValid({ ...lineage, masterVersion }), false);
  }
  assert.equal(galleryAssetAuthorityBindingLineageIsValid({ ...lineage, masterId: invalidIdentifierVectors[0] }), false);
  assert.equal(galleryAssetAuthorityBindingLineageIsValid({ ...lineage, assetId: invalidIdentifierVectors[0] }), false);
});

test("authority versions accept exactly non-negative safe integers", () => {
  for (const value of [0, 1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(galleryAssetAuthorityBindingVersionIsValid(value), true);
  }
  for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "0", null, undefined]) {
    assert.equal(galleryAssetAuthorityBindingVersionIsValid(value), false);
  }
});

test("lifecycle and action validators accept only the approved vocabulary", () => {
  for (const state of ["ACTIVE", "INVALIDATED", "SUPERSEDED"]) {
    assert.equal(galleryAssetAuthorityBindingStateIsValid(state), true);
  }
  for (const action of ["ESTABLISH", "INVALIDATE", "REACTIVATE", "SUPERSEDE"]) {
    assert.equal(galleryAssetAuthorityBindingActionIsValid(action), true);
  }
  for (const invalid of ["active", "RETIRED", "PUBLISH", "", null, 1]) {
    assert.equal(galleryAssetAuthorityBindingStateIsValid(invalid), false);
    assert.equal(galleryAssetAuthorityBindingActionIsValid(invalid), false);
  }
});

test("source-native evidence delegates to the shared certified structural validator", () => {
  assert.equal(galleryAssetAuthorityBindingEvidenceIsValid(validEvidenceVector), true);
  assert.equal(galleryAssetAuthorityBindingEvidenceIsValid(null), false);
  assert.equal(galleryAssetAuthorityBindingEvidenceIsValid({
    evidenceReference: validEvidenceVector.evidenceReference,
    recordedAt: validEvidenceVector.recordedAt,
  }), false);
  assert.equal(galleryAssetAuthorityBindingEvidenceIsValid({
    ...validEvidenceVector,
    authorityReference: invalidIdentifierVectors[0],
  }), false);
});

test("request structural validation composes the approved primitive contracts", () => {
  assert.equal(galleryAssetAuthorityBindingRequestIsStructurallyValid(request), true);
  for (const mutation of [
    { bindingId: invalidIdentifierVectors[0] },
    { eventId: invalidIdentifierVectors[0] },
    { operationId: invalidIdentifierVectors[0] },
    { masterId: invalidIdentifierVectors[0] },
    { masterVersion: 0 },
    { assetId: invalidIdentifierVectors[0] },
    { expectedVersion: -1 },
    { action: "PUBLISH" },
    { provenance: null },
    { createdAt: "not-a-date" },
  ]) {
    assert.equal(galleryAssetAuthorityBindingRequestIsStructurallyValid({ ...request, ...mutation }), false);
  }
});

test("fingerprint serialization is deterministic and sensitive to every approved covered field", () => {
  const tenantId = identity.tenantId;
  const subjectId = "issuer:1";
  const serialized = serializeGalleryAssetAuthorityBindingRequest(tenantId, subjectId, request);
  const fingerprint = fingerprintGalleryAssetAuthorityBindingRequest(tenantId, subjectId, request);
  assert.equal(serializeGalleryAssetAuthorityBindingRequest(tenantId, subjectId, request), serialized);
  assert.equal(fingerprintGalleryAssetAuthorityBindingRequest(tenantId, subjectId, request), fingerprint);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);

  const alternatives = [
    ["tenant:other", subjectId, request],
    [tenantId, "issuer:other", request],
    [tenantId, subjectId, { ...request, bindingId: "binding:other" }],
    [tenantId, subjectId, { ...request, eventId: "event:other" }],
    [tenantId, subjectId, { ...request, operationId: "operation:other" }],
    [tenantId, subjectId, { ...request, masterId: "master:other" }],
    [tenantId, subjectId, { ...request, masterVersion: 2 }],
    [tenantId, subjectId, { ...request, assetId: "asset:other" }],
    [tenantId, subjectId, { ...request, expectedVersion: 1 }],
    [tenantId, subjectId, { ...request, action: "INVALIDATE" }],
    [tenantId, subjectId, { ...request, provenance: { ...request.provenance, evidenceReference: "evidence:other" } }],
    [tenantId, subjectId, { ...request, createdAt: "2026-09-13T12:00:02.000Z" }],
  ];
  for (const [changedTenantId, changedSubjectId, changedRequest] of alternatives) {
    assert.notEqual(
      fingerprintGalleryAssetAuthorityBindingRequest(changedTenantId, changedSubjectId, changedRequest),
      fingerprint,
    );
  }
});
