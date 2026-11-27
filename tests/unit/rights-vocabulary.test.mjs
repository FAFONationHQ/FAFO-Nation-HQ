import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { evaluateEditorAssetReference } from "../../lib/domain/editor-assets.ts";
import { decodePersistedRightsAssessment, evaluateNrdcRights } from "../../lib/domain/rights.ts";
import { mapFafoGalleryRights } from "../../lib/store/build.ts";

const evidence = { evidenceReference: "evidence-1", authorityReference: "authority-1", recordedAt: "2026-09-13T00:00:00.000Z" };
const identity = { designId: "design-1", productionMasterId: "master-1", productionMasterVersion: "v1", assetId: "asset-1" };
const neutral = (overrides = {}) => ({ contractVersion: "NRDC-RIGHTS-1", tenantId: "tenant-neutral", identity: structuredClone(identity),
  purpose: "EDITOR_REUSE", usageDecision: "ALLOW", restrictionCodes: [], requiredConsentPurposes: [], consent: [],
  provenance: evidence, decisionReasons: ["POLICY_ALLOW"], decisionAuthorityReference: "authority-1", decisionVersion: 1, ...overrides });

test("neutral allow, deny, review, provenance, consent, tenant and object scope fail closed", () => {
  const scope = { tenantId: "tenant-neutral", identity, purpose: "EDITOR_REUSE" };
  assert.equal(evaluateNrdcRights(neutral(), scope).decision, "ALLOW");
  assert.equal(evaluateNrdcRights(neutral({ usageDecision: "DENY" }), scope).decision, "DENY");
  assert.equal(evaluateNrdcRights(neutral({ usageDecision: "REQUIRE_REVIEW" }), scope).decision, "REQUIRE_REVIEW");
  assert.equal(evaluateNrdcRights(neutral({ provenance: undefined }), scope).decision, "REQUIRE_REVIEW");
  assert.equal(evaluateNrdcRights(neutral({ requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"] }), scope).decision, "REQUIRE_REVIEW");
  assert.equal(evaluateNrdcRights(neutral(), { ...scope, tenantId: "other-tenant" }).decision, "REQUIRE_REVIEW");
  assert.equal(evaluateNrdcRights(neutral(), { ...scope, identity: { ...identity, assetId: "other-asset" } }).decision, "REQUIRE_REVIEW");
});

test("legacy vocabulary is read-only mapped and unknown values fail closed", () => {
  for (const [rights, decision, expected] of [["REUSABLE_FAFO_ASSET", "ALLOWED", "ALLOW"], ["REFERENCE_ONLY", "ALLOWED", "DENY"],
    ["PREVIOUS_CUSTOM_WORK", "ALLOWED", "REQUIRE_REVIEW"], ["OWNER_REVIEW_REQUIRED", "ALLOWED", "REQUIRE_REVIEW"]]) {
    const stored = { tenantId: "tenant-neutral", identity, purpose: "EDITOR_REFERENCE", rights, decision,
      requiredConsentPurposes: [], consent: [], provenance: evidence };
    const before = JSON.stringify(stored);
    assert.equal(decodePersistedRightsAssessment(stored)?.usageDecision, expected);
    assert.equal(JSON.stringify(stored), before);
  }
  assert.equal(decodePersistedRightsAssessment({ tenantId: "tenant-neutral", identity, purpose: "EDITOR_REFERENCE", rights: "UNKNOWN", decision: "ALLOWED", requiredConsentPurposes: [], consent: [] }), undefined);
});

test("neutral and FAFO fixtures use the same evaluator without canonical FAFO states", () => {
  const fafo = mapFafoGalleryRights({ rights: "REUSABLE_FAFO_ASSET", assessment: {
    tenantId: "fafo", identity, requiredConsentPurposes: [], consent: [], provenance: evidence,
    decisionReasons: ["FAFO_POLICY_MAPPING"], decisionAuthorityReference: "fafo-policy-1", decisionVersion: 1,
  } });
  assert.equal(evaluateNrdcRights(neutral(), { tenantId: "tenant-neutral", identity, purpose: "EDITOR_REUSE" }).decision, "ALLOW");
  assert.equal(evaluateNrdcRights(fafo, { tenantId: "fafo", identity, purpose: "EDITOR_REUSE" }).decision, "ALLOW");
  assert.doesNotMatch(JSON.stringify(fafo), /REUSABLE_FAFO_ASSET|REFERENCE_ONLY|PREVIOUS_CUSTOM_WORK|OWNER_REVIEW_REQUIRED/);
});

test("qualification and publication remain outside neutral rights authority", () => {
  const product = { catalogProductId: "p1", productionConfigurationId: "c1", productionMethodId: "m1" };
  const result = evaluateEditorAssetReference({ context: { tenantId: "tenant-neutral", product }, reference: identity,
    lineage: { tenantId: "tenant-neutral", identity, role: "PRODUCTION_MASTER", lifecycle: "ACTIVE", provenance: evidence }, rights: neutral() });
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes("QUALIFICATION_MISSING"));
  assert.equal(Object.hasOwn(neutral(), "publication"), false);
});

test("reusable domain has no store or FAFO rights vocabulary dependency", () => {
  const source = readFileSync(new URL("../../lib/domain/editor-assets.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /lib\/store|\.\.\/store|REUSABLE_FAFO_ASSET/);
});
