import assert from "node:assert/strict";
import { test } from "vitest";

import {
  compatibilityAuthority,
  compatibilityConfersOnlyQualification,
  defineCompatibilityDecision,
  sameCompatibilityDecisionKey,
} from "../../lib/foundation/product-compatibility.ts";

const ref = (authority, id, version = "1") => ({ authority, id, version });
const key = (overrides = {}) => ({
  tenantId: "tenant-a",
  artworkMaster: ref("NRDC-MOD-0016", "master-1", "3"),
  exactAsset: ref("NRDC-MOD-0016", "asset-derivative-1", "5"),
  product: ref("NRDC-MOD-0045", "product-1", "2"),
  variant: ref("NRDC-MOD-0045", "variant-1", "1"),
  surface: ref("NRDC-MOD-0045", "surface-front", "1"),
  nationalEdition: ref("NRDC-MOD-0045", "edition-us", "1"),
  manufacturingCapability: ref("provider-capability", "dtg-cotton", "4"),
  policy: ref("qualification-policy", "print-v1", "6"),
  qualificationVersion: "9",
  ...overrides,
});
const evidence = (overrides = {}) => ({
  evidence: ref("qualification-evidence", "evidence-1", "2"),
  state: "CURRENT",
  observedAt: "2026-11-28T10:00:00.000Z",
  freshUntil: "2026-12-28T10:00:00.000Z",
  source: "AUTHORITATIVE",
  alphaPreflight: ref("alpha-preflight", "alpha-1", "1"),
  providerCapability: ref("provider-capability", "dtg-cotton", "4"),
  governedLifecycle: ref("evidence-lifecycle", "lifecycle-1", "1"),
  ...overrides,
});
const decision = (overrides = {}) => defineCompatibilityDecision({
  decisionId: "decision-1",
  operationId: "operation-1",
  version: "1",
  key: key(),
  state: "COMPATIBLE",
  evidence: [evidence()],
  dependencyProvenance: [ref("NRDC-MOD-0016", "asset-derivative-1", "5"), ref("NRDC-MOD-0045", "product-1", "2")],
  decidedAt: "2026-11-28T10:01:00.000Z",
  ...overrides,
});

test("MOD-0046 requires the exact complete compatibility key and does not transit authority", () => {
  const current = decision();
  assert.deepEqual(compatibilityAuthority(current, key(), "2026-11-29T10:00:00.000Z"), { compatible: true, reason: "CURRENT_COMPATIBLE" });
  for (const changedKey of [
    key({ tenantId: "tenant-b" }),
    key({ exactAsset: ref("NRDC-MOD-0016", "asset-derivative-2", "5") }),
    key({ variant: ref("NRDC-MOD-0045", "variant-2", "1") }),
    key({ surface: ref("NRDC-MOD-0045", "surface-back", "1") }),
    key({ nationalEdition: ref("NRDC-MOD-0045", "edition-ca", "1") }),
    key({ manufacturingCapability: ref("provider-capability", "sublimation", "1") }),
  ]) assert.deepEqual(compatibilityAuthority(current, changedKey, "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "EXACT_KEY_MISMATCH" });
  assert.equal(sameCompatibilityDecisionKey(key(), key()), true);
});

test("MOD-0046 missing, unknown, stale, conflicting, and withdrawn evidence fail closed", () => {
  assert.deepEqual(compatibilityAuthority(undefined, key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "MISSING_EVIDENCE" });
  for (const state of ["INCOMPATIBLE", "REQUIRES_REVIEW", "UNKNOWN", "STALE", "WITHDRAWN"]) {
    assert.deepEqual(compatibilityAuthority(decision({ state }), key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "NON_COMPATIBLE_DECISION" });
  }
  assert.deepEqual(compatibilityAuthority(decision({ evidence: [evidence({ state: "STALE" })] }), key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "STALE_EVIDENCE" });
  assert.deepEqual(compatibilityAuthority(decision({ evidence: [evidence({ state: "CONFLICTING" })] }), key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "CONFLICTING_EVIDENCE" });
  assert.deepEqual(compatibilityAuthority(decision({ evidence: [evidence({ state: "WITHDRAWN" })] }), key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "WITHDRAWN_EVIDENCE" });
  assert.deepEqual(compatibilityAuthority(decision(), key(), "2027-01-01T10:00:00.000Z"), { compatible: false, reason: "STALE_EVIDENCE" });
});

test("MOD-0046 synthetic fixtures can test contracts but never establish commercial authority", () => {
  const synthetic = decision({ evidence: [evidence({ source: "SYNTHETIC_TEST" })] });
  assert.deepEqual(compatibilityAuthority(synthetic, key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "SYNTHETIC_EVIDENCE" });
  assert.throws(() => decision({ evidence: [evidence({ source: "UNVERIFIED" })] }), /evidence source/);
});

test("MOD-0046 compatibility remains separate from publication, availability, payment, and production", () => {
  const result = compatibilityAuthority(decision(), key(), "2026-11-29T10:00:00.000Z");
  assert.deepEqual(compatibilityConfersOnlyQualification(result), {
    compatible: true,
    publicationAuthorized: false,
    availabilityAuthorized: false,
    paymentAdmitted: false,
    productionApproved: false,
  });
});

test("MOD-0046 historical qualification remains evidence and cannot silently become current authority", () => {
  const historical = decision({ decisionId: "decision-historical", version: "1", evidence: [evidence({ freshUntil: "2026-11-28T10:30:00.000Z" })] });
  assert.deepEqual(compatibilityAuthority(historical, key(), "2026-11-29T10:00:00.000Z"), { compatible: false, reason: "STALE_EVIDENCE" });
  const renewed = decision({ decisionId: "decision-renewed", version: "2", supersedesDecisionId: "decision-historical" });
  assert.equal(renewed.supersedesDecisionId, "decision-historical");
  assert.deepEqual(compatibilityAuthority(renewed, key(), "2026-11-29T10:00:00.000Z"), { compatible: true, reason: "CURRENT_COMPATIBLE" });
});
