import assert from "node:assert/strict";
import { test } from "vitest";

import {
  applyStableSetOperation,
  assessStableSetCompletion,
  assertFafoStorefrontSet,
  defineStableSet,
  FAFO_STOREFRONT_COMPLETION_POLICY,
} from "../../lib/foundation/stable-set.ts";

const dependency = (id, version = "1") => ({ authority: "synthetic.test", id, version });
const candidate = (id, dependencyId = id) => ({ candidateId: id, version: "1", dependencies: [dependency(dependencyId)] });
const attempt = (id, candidateId, outcome, extra = {}) => ({ attemptId: id, candidateId, candidateVersion: "1", outcome, ...extra });
const slot = (slotId, role, order, state = "DELIVERED", extra = {}) => ({
  slotId,
  role,
  order,
  state,
  candidate: candidate(`candidate-${slotId}`),
  attempts: [attempt(`attempt-${slotId}`, `candidate-${slotId}`, state === "DELIVERED" ? "DELIVERED" : state === "FAILED" ? "FAILED" : "PENDING", state === "DELIVERED" ? { occurredAt: "2026-11-28T10:00:00.000Z" } : state === "FAILED" ? { occurredAt: "2026-11-28T10:00:00.000Z", failureReason: "synthetic failure" } : {})],
  ...extra,
});
const storefrontSet = (slots, overrides = {}) => defineStableSet({
  tenantId: "tenant-a",
  setId: "synthetic-set-1",
  version: 1,
  policy: FAFO_STOREFRONT_COMPLETION_POLICY,
  slots,
  impressions: [],
  operationReceipts: [],
  ...overrides,
});

test("MOD-0044 preserves the FAFO two-HOT/two-OPPORTUNITY set policy without making it the generic authority", () => {
  const set = storefrontSet([
    slot("hot-1", "HOT", 0),
    slot("hot-2", "HOT", 1),
    slot("opportunity-1", "OPPORTUNITY", 2),
    slot("opportunity-2", "OPPORTUNITY", 3),
  ]);
  assert.equal(assertFafoStorefrontSet(set), set);
  assert.deepEqual(assessStableSetCompletion(set), { state: "COMPLETE", delivered: 4, required: 4 });
  assert.throws(() => assertFafoStorefrontSet(storefrontSet([slot("hot-1", "HOT", 0), slot("hot-2", "HOT", 1), slot("hot-3", "HOT", 2), slot("opportunity-1", "OPPORTUNITY", 3)])));

  const generic = defineStableSet({
    ...set,
    setId: "synthetic-generic-set",
    policy: { policyId: "synthetic.generic", version: "1", requiredRoles: { PRIMARY: 1 }, allowDegraded: false },
    slots: [slot("primary-1", "PRIMARY", 0)],
  });
  assert.equal(assessStableSetCompletion(generic).state, "COMPLETE");
});

test("MOD-0044 completion is policy-specific and degraded truth requires explicit permission", () => {
  const incomplete = storefrontSet([
    slot("hot-1", "HOT", 0),
    slot("hot-2", "HOT", 1, "FAILED"),
    slot("opportunity-1", "OPPORTUNITY", 2),
    slot("opportunity-2", "OPPORTUNITY", 3),
  ]);
  assert.deepEqual(assessStableSetCompletion(incomplete), { state: "INCOMPLETE", delivered: 3, required: 4 });
  const degraded = defineStableSet({
    ...incomplete,
    policy: { ...incomplete.policy, policyId: "synthetic.degraded", allowDegraded: true, minimumDeliveredWhenDegraded: 3 },
  });
  assert.equal(assessStableSetCompletion(degraded).state, "DEGRADED");
});

test("MOD-0044 selective recovery preserves slot role, order, successful siblings, and interaction state", () => {
  const interactionStateRef = dependency("editor-state-1", "7");
  const original = storefrontSet([
    slot("hot-1", "HOT", 0),
    slot("hot-2", "HOT", 1, "FAILED", { interactionStateRef }),
    slot("opportunity-1", "OPPORTUNITY", 2),
    slot("opportunity-2", "OPPORTUNITY", 3),
  ]);
  const successfulBefore = original.slots.filter(({ state }) => state === "DELIVERED");
  const result = applyStableSetOperation(original, {
    kind: "RETRY_FAILED_SLOT",
    operationId: "retry-hot-2",
    materialFingerprint: "retry-hot-2-candidate-v2",
    expectedSetVersion: 1,
    slotId: "hot-2",
    attemptId: "attempt-hot-2-v2",
    replacement: { candidateId: "candidate-hot-2-v2", version: "2", dependencies: [dependency("candidate-hot-2-v2")] },
  });
  assert.deepEqual(result.affectedSlotIds, ["hot-2"]);
  assert.deepEqual(result.set.slots.filter(({ state }) => state === "DELIVERED"), successfulBefore);
  const recovered = result.set.slots.find(({ slotId }) => slotId === "hot-2");
  assert.equal(recovered.role, "HOT");
  assert.equal(recovered.order, 1);
  assert.deepEqual(recovered.interactionStateRef, interactionStateRef);
  assert.equal(recovered.attempts.at(-1).replacementForCandidateId, "candidate-hot-2");
});

test("MOD-0044 exact replay converges and changed-material reuse conflicts", () => {
  const original = storefrontSet([slot("hot-1", "HOT", 0), slot("hot-2", "HOT", 1, "FAILED"), slot("opportunity-1", "OPPORTUNITY", 2), slot("opportunity-2", "OPPORTUNITY", 3)]);
  const operation = {
    kind: "RETRY_FAILED_SLOT",
    operationId: "retry-1",
    materialFingerprint: "fingerprint-1",
    expectedSetVersion: 1,
    slotId: "hot-2",
    attemptId: "attempt-retry-1",
    replacement: candidate("replacement-1"),
  };
  const first = applyStableSetOperation(original, operation);
  const replay = applyStableSetOperation(first.set, operation);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.set, first.set);
  assert.throws(() => applyStableSetOperation(first.set, { ...operation, materialFingerprint: "changed-material" }), /changed material/);
});

test("MOD-0044 invalidation and revalidation are dependency- and slot-scoped", () => {
  const original = storefrontSet([
    slot("hot-1", "HOT", 0, "DELIVERED", { candidate: candidate("candidate-hot-1", "shared-dependency") }),
    slot("hot-2", "HOT", 1),
    slot("opportunity-1", "OPPORTUNITY", 2),
    slot("opportunity-2", "OPPORTUNITY", 3),
  ]);
  const invalidated = applyStableSetOperation(original, {
    kind: "INVALIDATE_DEPENDENCY",
    operationId: "invalidate-1",
    materialFingerprint: "shared-dependency-v1-invalid",
    expectedSetVersion: 1,
    dependency: dependency("shared-dependency"),
    reason: "synthetic dependency invalidation",
  });
  assert.deepEqual(invalidated.affectedSlotIds, ["hot-1"]);
  assert.equal(invalidated.set.slots[0].state, "INVALIDATED");
  assert.deepEqual(invalidated.set.slots.slice(1), original.slots.slice(1));
  const revalidated = applyStableSetOperation(invalidated.set, {
    kind: "REVALIDATE_SLOT",
    operationId: "revalidate-1",
    materialFingerprint: "hot-1-dependency-v2",
    expectedSetVersion: 2,
    slotId: "hot-1",
    candidate: { candidateId: "candidate-hot-1", version: "1", dependencies: [dependency("shared-dependency", "2")] },
  });
  assert.deepEqual(revalidated.affectedSlotIds, ["hot-1"]);
  assert.equal(revalidated.set.slots[0].state, "PENDING");
});

test("MOD-0044 impressions record actual exact delivery, never intended delivery", () => {
  const delivered = storefrontSet([slot("hot-1", "HOT", 0), slot("hot-2", "HOT", 1), slot("opportunity-1", "OPPORTUNITY", 2), slot("opportunity-2", "OPPORTUNITY", 3)]);
  const operation = {
    kind: "RECORD_IMPRESSION",
    operationId: "impression-operation-1",
    materialFingerprint: "impression-1-hot-1",
    expectedSetVersion: 1,
    impressionId: "impression-1",
    slotId: "hot-1",
    candidateId: "candidate-hot-1",
    attemptId: "attempt-hot-1",
    occurredAt: "2026-11-28T10:05:00.000Z",
  };
  assert.equal(applyStableSetOperation(delivered, operation).set.impressions.length, 1);
  assert.throws(() => applyStableSetOperation(delivered, { ...operation, operationId: "impression-operation-2", candidateId: "intended-but-not-delivered" }), /actual delivery truth/);
  const failed = storefrontSet([slot("hot-1", "HOT", 0, "FAILED"), slot("hot-2", "HOT", 1), slot("opportunity-1", "OPPORTUNITY", 2), slot("opportunity-2", "OPPORTUNITY", 3)]);
  assert.throws(() => applyStableSetOperation(failed, { ...operation, operationId: "impression-operation-3" }), /actual delivery truth/);
  assert.throws(() => defineStableSet({ ...failed, impressions: [{ impressionId: "forged-impression", slotId: "hot-1", candidateId: "candidate-hot-1", attemptId: "attempt-hot-1", occurredAt: "2026-11-28T10:05:00.000Z" }] }), /actual delivery truth/);
});

test("MOD-0044 identities are exact and tenant-qualified", () => {
  const valid = storefrontSet([slot("hot-1", "HOT", 0), slot("hot-2", "HOT", 1), slot("opportunity-1", "OPPORTUNITY", 2), slot("opportunity-2", "OPPORTUNITY", 3)]);
  assert.equal(valid.tenantId, "tenant-a");
  assert.throws(() => defineStableSet({ ...valid, tenantId: " tenant-a" }));
  assert.throws(() => defineStableSet({ ...valid, slots: [...valid.slots, { ...valid.slots[0], slotId: "hot-1" }] }), /unique/);
});
