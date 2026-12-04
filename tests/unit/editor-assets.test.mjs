import assert from "node:assert/strict";
import { test } from "vitest";
import { evaluateEditorAssetReference } from "../../lib/domain/editor-assets.ts";
import { createEditorBuild } from "../../lib/domain/editor.ts";

const clone = (value) => structuredClone(value);
const evidence = { evidenceReference: "evidence-1", authorityReference: "authority-1", recordedAt: "2026-09-07T00:00:00.000Z" };
function fixture() {
  const identity = { designId: "design-1", nationalEditionId: "edition-ca", productionMasterId: "master-ca",
    productionMasterVersion: "v1", derivativeId: "derivative-dtg", assetId: "file-1" };
  const product = { catalogProductId: "product-1", productionConfigurationId: "configuration-1",
    productionMethodId: "dtg", productionSurfaceId: "front", nationalEditionId: "edition-ca" };
  return { reference: clone(identity), context: { tenantId: "tenant-1", product: clone(product) },
    lineage: { tenantId: "tenant-1", identity: clone(identity), role: "METHOD_DERIVATIVE", lifecycle: "ACTIVE", provenance: evidence },
    rights: { contractVersion: "NRDC-RIGHTS-1", tenantId: "tenant-1", identity: clone(identity), purpose: "EDITOR_REUSE",
      usageDecision: "ALLOW", restrictionCodes: [], requiredConsentPurposes: [], consent: [], provenance: evidence,
      decisionReasons: ["TENANT_POLICY_ALLOW"], decisionAuthorityReference: "authority-1", decisionVersion: 1 },
    qualification: { tenantId: "tenant-1", identity: clone(identity), product: clone(product), status: "QUALIFIED", provenance: evidence } };
}
const expectReason = (input, reason, status = "INELIGIBLE") => {
  const result = evaluateEditorAssetReference(input);
  assert.equal(result.eligible, false);
  assert.equal(result.status, status);
  assert.ok(result.reasons.includes(reason), JSON.stringify(result));
  return result;
};

test("explicit qualified lineage, rights, and exact context permit an editor reference", () => {
  assert.deepEqual(evaluateEditorAssetReference(fixture()), { status: "ELIGIBLE", eligible: true, reasons: [] });
});

test("denied, missing, reference-only, and review-required rights never permit attachment", () => {
  const denied = fixture(); denied.rights.usageDecision = "DENY";
  expectReason(denied, "RIGHTS_DENIED");
  const missing = fixture(); delete missing.rights;
  expectReason(missing, "RIGHTS_MISSING");
  for (const [rights, reason, status] of [["DENY", "RIGHTS_DENIED", "INELIGIBLE"],
    ["REQUIRE_REVIEW", "RIGHTS_REVIEW_REQUIRED", "REVIEW_REQUIRED"]]) {
    const input = fixture(); input.rights.usageDecision = rights;
    expectReason(input, reason, status);
  }
});

test("required consent uses existing purpose-specific, latest-decision and revocation rules", () => {
  const input = fixture();
  input.rights.requiredConsentPurposes = ["CUSTOM_SHOP_GALLERY"];
  expectReason(input, "CONSENT_MISSING_OR_REVOKED");
  input.rights.consent = [{ purpose: "PUBLIC_MEMBER_PROFILE", status: "GRANTED", policyVersion: "v1", decidedAt: evidence.recordedAt }];
  expectReason(input, "CONSENT_MISSING_OR_REVOKED");
  input.rights.consent.push({ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", policyVersion: "v1", decidedAt: evidence.recordedAt });
  assert.equal(evaluateEditorAssetReference(input).eligible, true);
  input.rights.consent.push({ purpose: "CUSTOM_SHOP_GALLERY", status: "REVOKED", policyVersion: "v1", decidedAt: evidence.recordedAt });
  expectReason(input, "CONSENT_MISSING_OR_REVOKED");
});

test("gallery publication consent alone never establishes editor reuse permission", () => {
  const input = fixture(); input.rights.usageDecision = "REQUIRE_REVIEW";
  input.rights.requiredConsentPurposes = ["CUSTOM_SHOP_GALLERY"];
  input.rights.consent = [{ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", policyVersion: "v1", decidedAt: evidence.recordedAt }];
  expectReason(input, "RIGHTS_REVIEW_REQUIRED", "REVIEW_REQUIRED");
  input.rights.usageDecision = "ALLOW";
  input.rights.purpose = "CUSTOM_SHOP_GALLERY";
  expectReason(input, "RIGHTS_SCOPE_MISMATCH");
});

for (const [key, value, reason] of [
  ["catalogProductId", "other-product", "PRODUCT_MISMATCH"],
  ["productionMethodId", "embroidery", "METHOD_MISMATCH"],
  ["productionSurfaceId", "back", "SURFACE_MISMATCH"],
  ["productionConfigurationId", "other-configuration", "CONFIGURATION_MISMATCH"],
  ["variantId", "other-variant", "VARIANT_MISMATCH"],
  ["nationalEditionId", "edition-us", "NATIONAL_EDITION_MISMATCH"],
]) {
  test("qualification coverage rejects " + key + " mismatch", () => {
    const input = fixture(); input.qualification.product[key] = value;
    expectReason(input, reason);
  });
}

test("Canadian and American masters are distinct identities even for the same design/version", () => {
  const input = fixture();
  input.reference.nationalEditionId = "edition-us";
  input.reference.productionMasterId = "master-us";
  expectReason(input, "NATIONAL_EDITION_MISMATCH");
  expectReason(input, "REFERENCE_MISMATCH");
});

for (const [status, reason, resultStatus] of [
  ["UNKNOWN", "QUALIFICATION_UNKNOWN", "REVIEW_REQUIRED"],
  ["REVIEW_REQUIRED", "QUALIFICATION_REVIEW_REQUIRED", "REVIEW_REQUIRED"],
  ["INCOMPATIBLE", "INCOMPATIBLE", "INELIGIBLE"],
  ["SUPERSEDED", "QUALIFICATION_SUPERSEDED", "INELIGIBLE"],
]) {
  test(status + " qualification is not silently eligible", () => {
    const input = fixture(); input.qualification.status = status;
    expectReason(input, reason, resultStatus);
  });
}

test("superseded master/version remains identifiable but is not selectable as current", () => {
  const input = fixture(); input.lineage.lifecycle = "SUPERSEDED";
  const before = clone(input);
  expectReason(input, "MASTER_SUPERSEDED");
  assert.equal(input.lineage.identity.productionMasterVersion, "v1");
  assert.deepEqual(input, before);
  input.reference.productionMasterVersion = "v2";
  expectReason(input, "REFERENCE_MISMATCH");
});

test("derivative and design IDs cannot substitute for production-master identity", () => {
  for (const key of ["derivativeId", "designId", "assetId"]) {
    const input = fixture(); input.reference[key] = input.reference.productionMasterId;
    expectReason(input, "IDENTITY_COLLISION");
  }
  const input = fixture(); input.lineage.role = "PRODUCTION_MASTER";
  expectReason(input, "REFERENCE_MISMATCH");
  const missing = fixture(); delete missing.lineage.identity.derivativeId;
  expectReason(missing, "DERIVATIVE_LINEAGE_MISSING");
});

test("presentation files and a provider qualification ID are not qualification evidence", () => {
  const input = fixture(); input.lineage.role = "PRESENTATION_ASSET";
  expectReason(input, "PRESENTATION_ONLY");
  const provider = fixture();
  for (const identity of [provider.reference, provider.lineage.identity, provider.rights.identity, provider.qualification.identity]) {
    identity.providerQualificationReferenceId = "provider-reference-only";
  }
  delete provider.qualification.provenance;
  expectReason(provider, "QUALIFICATION_EVIDENCE_MISSING", "REVIEW_REQUIRED");
});

test("missing lineage, qualification, surface, and provenance remain unresolved", () => {
  for (const [field, reason] of [["lineage", "LINEAGE_MISSING"], ["qualification", "QUALIFICATION_MISSING"]]) {
    const input = fixture(); delete input[field];
    expectReason(input, reason, "REVIEW_REQUIRED");
  }
  for (const [field, reason] of [["lineage", "LINEAGE_EVIDENCE_MISSING"],
    ["rights", "RIGHTS_EVIDENCE_MISSING"], ["qualification", "QUALIFICATION_EVIDENCE_MISSING"]]) {
    const input = fixture(); delete input[field].provenance;
    expectReason(input, reason, "REVIEW_REQUIRED");
  }
  const input = fixture(); delete input.context.product.productionSurfaceId; delete input.qualification.product.productionSurfaceId;
  expectReason(input, "SURFACE_UNRESOLVED", "REVIEW_REQUIRED");
});

test("malformed historical lineage and qualification evidence remains readable but cannot establish eligibility", () => {
  const input = fixture();
  input.lineage.provenance = {
    ...input.lineage.provenance,
    authorityReference: 123,
  };
  input.qualification.provenance = {
    ...input.qualification.provenance,
    recordedAt: "2026-09-07T00:00:00",
  };
  const before = clone(input);
  const result = evaluateEditorAssetReference(input);
  assert.deepEqual(result, {
    status: "REVIEW_REQUIRED",
    eligible: false,
    reasons: ["LINEAGE_EVIDENCE_MISSING", "QUALIFICATION_EVIDENCE_MISSING"],
  });
  assert.deepEqual(input, before);
});

test("tenant scope fails before exposing other-tenant assessment details", () => {
  const input = fixture(); input.qualification.tenantId = "other-tenant"; input.qualification.status = "INCOMPATIBLE";
  assert.deepEqual(evaluateEditorAssetReference(input), { status: "INELIGIBLE", eligible: false, reasons: ["TENANT_MISMATCH"] });
});

test("national edition never derives from commerce region, currency, or destination", () => {
  for (const key of ["commerceRegion", "currency", "fulfillmentDestinationId"]) {
    const input = fixture(); input.context[key] = "CA";
    expectReason(input, "PROHIBITED_COMMERCE_CONTEXT");
  }
});

test("reason ordering is deterministic and evaluation never mutates canonical editor context", () => {
  const input = fixture();
  const build = createEditorBuild({ buildId: "build-1", tenantId: input.context.tenantId,
    owner: { kind: "GUEST", guestId: "guest-1" }, createdAt: evidence.recordedAt,
    state: { product: input.context.product, elements: [] } });
  input.context.product = build.product;
  input.rights.usageDecision = "DENY";
  input.qualification.product.productionMethodId = "other-method";
  input.qualification.status = "UNKNOWN";
  const before = clone({ input, build });
  const expected = { status: "INELIGIBLE", eligible: false,
    reasons: ["RIGHTS_DENIED", "METHOD_MISMATCH", "QUALIFICATION_UNKNOWN"] };
  assert.deepEqual(evaluateEditorAssetReference(input), expected);
  assert.deepEqual(evaluateEditorAssetReference(input), expected);
  assert.deepEqual({ input, build }, before);
  assert.ok(Object.isFrozen(evaluateEditorAssetReference(input).reasons));
});
