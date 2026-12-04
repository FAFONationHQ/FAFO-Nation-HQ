import assert from "node:assert/strict";
import { test } from "vitest";

import { qualificationAuthorityTransitionInputIsStructurallyValid } from "../../lib/foundation/prisma-qualification-authority-repository.ts";
import { validEvidenceVector } from "../fixtures/authority-evidence-vectors.mjs";

const establishment = Object.freeze({
  action: "ESTABLISH",
  applicabilityScopeId: "qualification-scope:1",
  applicability: Object.freeze({
    assetAuthorityBindingId: "asset-authority-binding:1",
    key: Object.freeze({
      tenantId: "tenant:qualification-authority",
      artworkMaster: Object.freeze({ authority: "gallery", id: "master:1", version: "master-version:1" }),
      exactAsset: Object.freeze({ authority: "gallery", id: "asset:1", version: "asset-version:1" }),
      product: Object.freeze({ authority: "NRDC-MOD-0045", id: "product:1", version: "product-version:1" }),
      variant: Object.freeze({ authority: "NRDC-MOD-0045", id: "variant:1", version: "variant-version:1" }),
      surface: Object.freeze({ authority: "NRDC-MOD-0045", id: "surface:1", version: "surface-version:1" }),
      manufacturingCapability: Object.freeze({ authority: "manufacturer", id: "capability:1", version: "capability-version:1" }),
      policy: Object.freeze({ authority: "policy", id: "policy:1", version: "policy-version:1" }),
      qualificationVersion: "qualification-version:1",
    }),
    bindings: Object.freeze({
      artworkMasterVersion: 1,
      productVersion: 1,
      variantVersion: 1,
      surfaceVersion: 1,
    }),
  }),
  operation: Object.freeze({
    operationId: "qualification-authority-operation:1",
    requestFingerprint: "qualification-authority-fingerprint:1",
    expectedVersion: 0,
  }),
  provenance: validEvidenceVector,
  authority: Object.freeze({ authorityId: "qualification-authority:1", version: 0 }),
  qualification: Object.freeze({ qualificationId: "qualification:1", qualificationPersistenceVersion: 1 }),
  resultingState: "ACTIVE",
});

test("qualification authority references accept version zero", () => {
  assert.equal(qualificationAuthorityTransitionInputIsStructurallyValid(establishment), true);
});

test("qualification authority references reject invalid versions without weakening qualification versions", () => {
  for (const version of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "0", null, undefined]) {
    assert.equal(qualificationAuthorityTransitionInputIsStructurallyValid({
      ...establishment,
      authority: { ...establishment.authority, version },
    }), false);
  }
  assert.equal(qualificationAuthorityTransitionInputIsStructurallyValid({
    ...establishment,
    qualification: { ...establishment.qualification, qualificationPersistenceVersion: 0 },
  }), false);
});
