import assert from "node:assert/strict";
import { test } from "vitest";

import { createPlatformModuleHealthDecisionEvent } from "../../lib/foundation/events.ts";
import { operationsManifest, controlPlaneCanonicalRegistry } from "../../lib/foundation/fafo-composition.ts";
import {
  OPS_CASE_STATES,
  PLATFORM_HEALTH_EPISODE_STATES,
  PLATFORM_HEALTH_EVENT_RECEIPT_EFFECTS,
  compareHealthEventPosition,
  healthEpisodeIdentity,
  healthEpisodeIdentityKey,
  healthEventReceiptIdentity,
  healthEventPosition,
  isQualifiedHealthyDecision,
} from "../../lib/foundation/ops.ts";
import { MODULE_HEALTH_STATES, canonicalModuleId } from "../../lib/foundation/modules.ts";

const snapshot = (overrides = {}) => ({
  canonicalModuleId: "NRDC-MOD-0030",
  capabilityId: "payments.checkout",
  state: "FAILED",
  operationalState: "ENABLED",
  reasonCode: "PROVIDER_UNAVAILABLE",
  initiatedBy: "SYSTEM",
  changedAt: "2026-09-12T08:00:00.000Z",
  version: 4,
  ...overrides,
});

const decision = (previousOverrides = {}, resultingOverrides = {}) =>
  createPlatformModuleHealthDecisionEvent({
    previous: snapshot(previousOverrides),
    resulting: snapshot({
      changedAt: "2026-09-12T08:01:00.000Z",
      version: 5,
      ...resultingOverrides,
    }),
  });

test("MOD-0005 is canonical provider-neutral Slice-A foundation", () => {
  assert.equal(operationsManifest.id, "NRDC-MOD-0005");
  assert.equal(operationsManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.equal(operationsManifest.persistenceAuthority.includes("contracts only"), true);
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "operations"), "NRDC-MOD-0005");
  assert.deepEqual(PLATFORM_HEALTH_EPISODE_STATES, ["OPEN", "RESTORED"]);
  assert.deepEqual(PLATFORM_HEALTH_EVENT_RECEIPT_EFFECTS, [
    "OPENED",
    "ADVANCED",
    "RESTORED",
    "NO_OPEN_EPISODE",
    "IGNORED_STALE",
  ]);
});

test("health episode identity is exact across scope, module, and capability", () => {
  const event = decision();
  const identity = healthEpisodeIdentity(event);
  assert.deepEqual(identity, {
    scope: { kind: "GLOBAL" },
    canonicalModuleId: "NRDC-MOD-0030",
    capabilityId: "payments.checkout",
  });
  assert.equal(
    healthEpisodeIdentityKey(identity),
    "global:NRDC-MOD-0030:payments.checkout",
  );
});

test("health decisions have deterministic CAS ordering independent of delivery", () => {
  const earlier = healthEventPosition(decision());
  const later = healthEventPosition(decision(
    { version: 5, changedAt: "2026-09-12T08:01:00.000Z" },
    { version: 6, changedAt: "2026-09-12T08:02:00.000Z" },
  ));
  assert.equal(compareHealthEventPosition(earlier, later) < 0, true);
  assert.equal(compareHealthEventPosition(later, earlier) > 0, true);
  assert.equal(compareHealthEventPosition(earlier, earlier), 0);
});

test("receipt identity binds one canonical event and makes duplicate delivery recognizable", () => {
  const event = decision();
  const firstDelivery = healthEventReceiptIdentity(event);
  const duplicateDelivery = healthEventReceiptIdentity(event);
  assert.deepEqual(duplicateDelivery, firstDelivery);
  assert.equal(firstDelivery.eventId, event.eventId);
  assert.equal(firstDelivery.sourceModule, "NRDC-MOD-0003");
  assert.equal(firstDelivery.position.resultingCasVersion, event.healthDecision.resultingCasVersion);
});

test("only MOD-0003 authoritative HEALTHY results qualify episode restoration", () => {
  for (const state of MODULE_HEALTH_STATES.filter((state) => state !== "HEALTHY")) {
    assert.equal(isQualifiedHealthyDecision(decision({}, { state })), false, state);
  }
  assert.equal(isQualifiedHealthyDecision(decision({}, {
    state: "HEALTHY",
    operationalState: "ENABLED",
  })), false, "HEALTHY without canonical qualification evidence");
  const restored = decision({}, {
    state: "HEALTHY",
    operationalState: "ENABLED",
    reasonCode: "RECOVERY_REQUALIFIED",
    evidence: {
      evidenceRef: "test://health/restored",
      observedAt: "2026-09-12T08:00:00.000Z",
      freshUntil: "2026-09-12T08:10:00.000Z",
      implementationRef: "foundation@1.0.0",
      requiredDependenciesHealthy: true,
      dependencyAssessmentRef: "test://dependencies/restored",
      dependenciesAssessedAt: "2026-09-12T08:00:00.000Z",
      decisionServiceRef: "service://module-health",
    },
  });
  assert.equal(restored.sourceModule, "NRDC-MOD-0003");
  assert.equal(isQualifiedHealthyDecision(restored), true);
  assert.equal(OPS_CASE_STATES.includes("RESTORED"), true);
  assert.notStrictEqual(OPS_CASE_STATES, PLATFORM_HEALTH_EPISODE_STATES);
});
