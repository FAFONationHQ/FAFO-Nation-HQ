import assert from "node:assert/strict";
import { test } from "vitest";

import {
  createLogicalPayment,
  createPaymentAttempt,
  createCheckoutFunnelEvent,
  transitionPaymentAttempt,
} from "../../lib/foundation/commerce/index.ts";
import {
  defineModuleConfiguration,
  moduleConfigurationKey,
} from "../../lib/foundation/configuration.ts";
import {
  createPlatformEvent,
  createPlatformModuleHealthDecisionEvent,
} from "../../lib/foundation/events.ts";
import {
  controlPlaneCanonicalRegistry,
  controlPlaneManifest,
  moduleHealthManifest,
  tenantScopeManifest,
} from "../../lib/foundation/fafo-composition.ts";
import {
  MODULE_DEPENDENCY_CLASSES,
  MODULE_HEALTH_STATES,
  MODULE_LIFECYCLE_STATES,
  MODULE_OPERATIONAL_STATES,
  ModuleCompositionError,
  capabilityHealthFromDurable,
  canonicalModuleId,
  defineCanonicalModuleManifest,
  defineCanonicalModuleRegistry,
  defineCapabilityHealthSnapshot,
  evaluateDurableModuleHealth,
  moduleCapabilityIsAdmitted,
  transitionModuleHealth,
} from "../../lib/foundation/modules.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";

const qualificationEvidence = (overrides = {}) => ({
  evidenceRef: "test://health/qualification-1",
  observedAt: "2026-09-08T00:00:00.000Z",
  freshUntil: "2026-09-08T00:10:00.000Z",
  implementationRef: "foundation@1.0.0",
  requiredDependenciesHealthy: true,
  dependencyAssessmentRef: "test://dependencies/assessment-1",
  dependenciesAssessedAt: "2026-09-08T00:00:01.000Z",
  decisionServiceRef: "service://module-health",
  ...overrides,
});

test("canonical manifests require complete Contract V1 semantics", () => {
  assert.equal(controlPlaneManifest.id, "NRDC-MOD-0001");
  assert.equal(moduleHealthManifest.scope, "GLOBAL_OR_TENANT");
  assert.equal(tenantScopeManifest.healthContract.applicability, "NOT_APPLICABLE");
  assert.deepEqual(
    moduleHealthManifest.dependencies.map(({ classification }) => classification),
    ["REQUIRED", "OPERATIONAL", "OPERATIONAL"],
  );
  assert.deepEqual(MODULE_DEPENDENCY_CLASSES, [
    "REQUIRED",
    "OPTIONAL",
    "FALLBACK",
    "DEGRADED",
    "OPERATIONAL",
    "PROHIBITED",
  ]);
  assert.throws(
    () => defineCanonicalModuleManifest({ ...controlPlaneManifest, evidenceContract: "" }),
    ModuleCompositionError,
  );
  assert.throws(
    () => defineCanonicalModuleManifest({
      ...moduleHealthManifest,
      healthContract: { applicability: "APPLICABLE", evidence: [], freshness: "five minutes" },
    }),
    ModuleCompositionError,
  );
});

test("canonical identity aliases resolve to one authority", () => {
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "payments"), "NRDC-MOD-0030");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "stripe-payments"), "NRDC-MOD-0031");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "paypal-payments"), "NRDC-MOD-0032");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "NRDC-MOD-0030"), "NRDC-MOD-0030");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "unknown"), undefined);
  assert.throws(
    () => defineCanonicalModuleRegistry([controlPlaneManifest], [
      { canonicalId: "NRDC-MOD-0030", aliases: ["payments"] },
      { canonicalId: "NRDC-MOD-0031", aliases: ["payments"] },
    ]),
    ModuleCompositionError,
  );
  assert.throws(
    () => defineCanonicalModuleRegistry([controlPlaneManifest, controlPlaneManifest]),
    ModuleCompositionError,
  );
});

test("lifecycle, operational enablement, and canonical health are distinct", () => {
  assert.deepEqual(MODULE_HEALTH_STATES, [
    "HEALTHY",
    "DEGRADED",
    "STALE",
    "UNCERTAIN",
    "FAILED",
    "QUARANTINED",
    "RECOVERING",
    "REQUALIFYING",
  ]);
  assert.equal(MODULE_HEALTH_STATES.includes("ACTIVE"), false);
  assert.deepEqual(MODULE_OPERATIONAL_STATES, ["ENABLED", "DISABLED"]);
  assert.deepEqual(MODULE_LIFECYCLE_STATES, ["EXPERIMENTAL", "SUPPORTED", "DEPRECATED", "RETIRED"]);

  const health = defineCapabilityHealthSnapshot({
    moduleId: "NRDC-MOD-0003",
    capability: "control-plane.health",
    state: "HEALTHY",
    evidenceRef: "test://health/qualified",
    observedAt: "2026-09-08T00:00:00.000Z",
    freshUntil: "2026-09-08T00:10:00.000Z",
  });
  assert.equal(moduleCapabilityIsAdmitted({
    manifest: moduleHealthManifest,
    operational: {
      moduleId: "NRDC-MOD-0003",
      state: "ENABLED",
      registered: true,
      configured: true,
    },
    health,
    requiredDependenciesHealthy: true,
    authorized: true,
  }, new Date("2026-09-08T00:05:00.000Z")), true);
  assert.equal(moduleCapabilityIsAdmitted({
    manifest: moduleHealthManifest,
    operational: {
      moduleId: "NRDC-MOD-0003",
      state: "DISABLED",
      registered: true,
      configured: true,
    },
    health,
    requiredDependenciesHealthy: true,
    authorized: true,
  }, new Date("2026-09-08T00:05:00.000Z")), false);
  assert.equal(moduleCapabilityIsAdmitted({
    manifest: moduleHealthManifest,
    operational: {
      moduleId: "NRDC-MOD-0003",
      state: "ENABLED",
      registered: true,
      configured: true,
    },
    health,
    requiredDependenciesHealthy: true,
    authorized: true,
  }, new Date("2026-09-08T00:11:00.000Z")), false);
});

test("durable health evaluation fails closed and derives freshness without mutation", () => {
  const base = {
    moduleId: "NRDC-MOD-0003",
    canonicalModuleId: "NRDC-MOD-0003",
    capabilityId: "control-plane.health",
    tenantId: "tenant-a",
    state: "HEALTHY",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: "2026-09-08T00:00:02.000Z",
    version: 2,
  };
  assert.equal(evaluateDurableModuleHealth(base, new Date("2026-09-08T00:05:00.000Z")).state, "UNCERTAIN");
  assert.equal(evaluateDurableModuleHealth({
    ...base,
    evidence: qualificationEvidence({ implementationRef: undefined }),
  }, new Date("2026-09-08T00:05:00.000Z")).state, "UNCERTAIN");
  assert.equal(evaluateDurableModuleHealth({
    ...base,
    evidence: qualificationEvidence({ observedAt: "2026-09-08T00:06:00.000Z" }),
  }, new Date("2026-09-08T00:05:00.000Z")).state, "UNCERTAIN");
  const qualified = { ...base, evidence: qualificationEvidence() };
  assert.equal(evaluateDurableModuleHealth(qualified, new Date("2026-09-08T00:05:00.000Z")).state, "HEALTHY");
  assert.equal(evaluateDurableModuleHealth(qualified, new Date("2026-09-08T00:10:00.000Z")).state, "STALE");
  assert.equal(qualified.state, "HEALTHY");
  assert.equal(evaluateDurableModuleHealth({
    ...qualified,
    operationalState: "DISABLED",
  }, new Date("2026-09-08T00:05:00.000Z")).state, "UNCERTAIN");

  const capability = capabilityHealthFromDurable(qualified, new Date("2026-09-08T00:05:00.000Z"));
  assert.equal(moduleCapabilityIsAdmitted({
    manifest: moduleHealthManifest,
    operational: {
      moduleId: "NRDC-MOD-0003",
      tenantId: "tenant-a",
      state: "ENABLED",
      registered: true,
      configured: true,
    },
    health: capability,
    requiredDependenciesHealthy: true,
    authorized: true,
  }, new Date("2026-09-08T00:05:00.000Z")), true);
  const degraded = capabilityHealthFromDurable({ ...qualified, state: "DEGRADED" }, new Date("2026-09-08T00:05:00.000Z"));
  assert.equal(moduleCapabilityIsAdmitted({
    manifest: moduleHealthManifest,
    operational: {
      moduleId: "NRDC-MOD-0003",
      tenantId: "tenant-a",
      state: "ENABLED",
      registered: true,
      configured: true,
    },
    health: degraded,
    requiredDependenciesHealthy: true,
    authorized: true,
  }, new Date("2026-09-08T00:05:00.000Z")), false);
});

test("module configuration identity includes tenant and environment without storing secrets", () => {
  const left = defineModuleConfiguration({
    id: "config-a",
    moduleId: "commerce-payments",
    scope: tenantScope("tenant-a"),
    environment: "preview",
    enabled: true,
    version: 1,
    values: { recommendedMethod: "card" },
    secretReferences: { providerKey: "vault://tenant-a/stripe" },
    updatedAt: "2026-08-23T00:00:00.000Z",
  });
  const right = { ...left, id: "config-b", scope: tenantScope("tenant-b") };

  assert.notEqual(moduleConfigurationKey(left), moduleConfigurationKey(right));
  assert.equal(JSON.stringify(left).includes("sk_live"), false);
  assert.throws(() => defineModuleConfiguration({
    ...left,
    id: "config-secret",
    values: { providerSecret: "must-not-be-stored" },
  }));
});

test("canonical events minimize metadata and retain module, tenant, correlation, and severity", () => {
  const event = createPlatformEvent({
    eventId: "event-1",
    eventType: "commerce.checkout.technical_failure",
    eventVersion: 1,
    occurredAt: "2026-08-23T00:00:00.000Z",
    sourceModule: "commerce-checkout",
    scope: tenantScope("tenant-a"),
    resource: { type: "CHECKOUT", id: "checkout-1" },
    correlationId: "correlation-1",
    severity: "RED_FLAG",
    classification: "OPERATIONAL",
    metadata: {
      provider: "fake-payment",
      durationMs: 800,
      cardToken: "must-not-survive",
      nested: { private: true },
    },
    provenance: { kind: "SYSTEM" },
  });

  assert.deepEqual(event.metadata, { provider: "fake-payment", durationMs: 800 });
  assert.equal(event.scope.tenantId, "tenant-a");
  assert.equal(event.severity, "RED_FLAG");
});

test("module health decision events preserve authoritative tenant and global transition evidence", () => {
  const previous = {
    moduleId: "module-health",
    canonicalModuleId: "NRDC-MOD-0003",
    capabilityId: "control-plane.health",
    tenantId: "tenant-a",
    state: "REQUALIFYING",
    operationalState: "ENABLED",
    reasonCode: "RECOVERY_VALIDATED",
    initiatedBy: "OPERATOR",
    changedAt: "2026-09-08T00:04:00.000Z",
    version: 7,
    recoveryValidation: {
      outcome: "PASSED",
      validatedAt: "2026-09-08T00:04:00.000Z",
      validatorRef: "health-check-1",
    },
  };
  const resulting = {
    ...previous,
    state: "HEALTHY",
    reasonCode: "QUALIFIED",
    changedAt: "2026-09-08T00:05:00.000Z",
    version: 8,
    evidence: qualificationEvidence({ decisionActorRef: "operator://owner" }),
  };
  const event = createPlatformModuleHealthDecisionEvent({
    previous,
    resulting,
    correlationId: "health-correlation-1",
    causationId: "health-cause-1",
  });
  assert.equal(event.eventId, "health:tenant:tenant-a:NRDC-MOD-0003:control-plane.health:8");
  assert.equal(event.eventType, "platform.module_health.decision");
  assert.equal(event.eventVersion, 1);
  assert.equal(event.sourceModule, "NRDC-MOD-0003");
  assert.equal(event.classification, "AUDIT");
  assert.equal(event.severity, "GENERAL");
  assert.deepEqual(event.scope, tenantScope("tenant-a"));
  assert.equal(event.correlationId, "health-correlation-1");
  assert.equal(event.causationId, "health-cause-1");
  assert.deepEqual(event.healthDecision, {
    canonicalModuleId: "NRDC-MOD-0003",
    capabilityId: "control-plane.health",
    previousEvaluatedHealth: "REQUALIFYING",
    resultingEvaluatedHealth: "HEALTHY",
    resultingOperationalState: "ENABLED",
    reason: "QUALIFIED",
    decisionTimestamp: "2026-09-08T00:05:00.000Z",
    evidence: qualificationEvidence({ decisionActorRef: "operator://owner" }),
    recoveryRequalificationContext: previous.recoveryValidation,
    resultingCasVersion: 8,
    decisionProvenance: { kind: "OPERATOR", reference: "operator://owner" },
  });
  assert.deepEqual(Object.keys(event.metadata).sort(), [
    "canonicalModuleId",
    "capabilityId",
    "operationalState",
    "resultingHealth",
    "resultingVersion",
  ]);
  assert.equal("evidence" in event.metadata, false);

  const globalEvent = createPlatformModuleHealthDecisionEvent({
    previous: { ...previous, tenantId: undefined },
    resulting: { ...resulting, tenantId: undefined },
  });
  assert.deepEqual(globalEvent.scope, { kind: "GLOBAL" });
  assert.equal(globalEvent.eventId, "health:global:NRDC-MOD-0003:control-plane.health:8");
  assert.throws(() => createPlatformModuleHealthDecisionEvent({
    previous,
    resulting: { ...resulting, tenantId: "tenant-b" },
  }), /identity must remain stable/);
});

test("module recovery requires requalification and fresh affirmative evidence", () => {
  const contained = {
    moduleId: "NRDC-MOD-0003",
    tenantId: "tenant-a",
    state: "QUARANTINED",
    reasonCode: "PROVIDER_UNAVAILABLE",
    initiatedBy: "SYSTEM",
    changedAt: "2026-08-23T00:00:00.000Z",
  };
  assert.throws(
    () => transitionModuleHealth(contained, {
      ...contained,
      state: "HEALTHY",
      operationalState: "ENABLED",
      evidence: qualificationEvidence(),
    }),
    ModuleCompositionError,
  );
  const recovering = transitionModuleHealth(contained, {
    ...contained,
    state: "RECOVERING",
  });
  assert.throws(() => transitionModuleHealth(recovering, {
    ...recovering,
    state: "HEALTHY",
    operationalState: "ENABLED",
    evidence: qualificationEvidence(),
  }), ModuleCompositionError);
  const requalifying = transitionModuleHealth(recovering, {
    ...recovering,
    state: "REQUALIFYING",
    recoveryValidation: {
      outcome: "PASSED",
      validatedAt: "2026-08-23T00:05:00.000Z",
      validatorRef: "health-check-1",
    },
  });
  assert.throws(() => transitionModuleHealth(requalifying, {
    ...requalifying,
    state: "HEALTHY",
  }), ModuleCompositionError);
  const restored = transitionModuleHealth(requalifying, {
    ...requalifying,
    state: "HEALTHY",
    operationalState: "ENABLED",
    changedAt: "2026-09-08T00:05:00.000Z",
    evidence: qualificationEvidence(),
  });
  assert.equal(restored.state, "HEALTHY");
  assert.equal(contained.state, "QUARANTINED");
});

test("stale health requires newer replacement evidence", () => {
  const stale = {
    moduleId: "NRDC-MOD-0003",
    canonicalModuleId: "NRDC-MOD-0003",
    capabilityId: "control-plane.health",
    tenantId: "tenant-a",
    state: "STALE",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: "2026-09-08T00:11:00.000Z",
    evidence: qualificationEvidence(),
  };
  assert.throws(() => transitionModuleHealth(stale, {
    ...stale,
    state: "HEALTHY",
    changedAt: "2026-09-08T00:12:00.000Z",
  }), ModuleCompositionError);
  const restored = transitionModuleHealth(stale, {
    ...stale,
    state: "HEALTHY",
    changedAt: "2026-09-08T00:12:00.000Z",
    evidence: qualificationEvidence({
      evidenceRef: "test://health/qualification-2",
      observedAt: "2026-09-08T00:11:30.000Z",
      freshUntil: "2026-09-08T00:20:00.000Z",
    }),
  });
  assert.equal(restored.state, "HEALTHY");
});

test("method switching creates a new attempt under one provider-neutral logical payment", () => {
  const payment = createLogicalPayment({ id: "payment-1", checkoutId: "checkout-1" });
  const first = createPaymentAttempt({
    id: "attempt-1",
    payment,
    sequence: 1,
    provider: "provider-a",
    method: "card",
    origin: "INITIAL",
    idempotencyKey: "attempt-key-1",
  });
  const switched = createPaymentAttempt({
    id: "attempt-2",
    payment,
    sequence: 2,
    provider: "provider-b",
    method: "paypal",
    origin: "METHOD_SWITCH",
    previousAttemptId: first.id,
    idempotencyKey: "attempt-key-2",
  });

  assert.equal(first.paymentId, switched.paymentId);
  assert.equal(first.checkoutId, switched.checkoutId);
  assert.equal(transitionPaymentAttempt(first, "ATTEMPTED").state, "ATTEMPTED");
  assert.equal(transitionPaymentAttempt(transitionPaymentAttempt(first, "ATTEMPTED"), "UNKNOWN").state, "UNKNOWN");
});

test("checkout observability distinguishes technical failure from abandonment", () => {
  const event = createCheckoutFunnelEvent({
    eventId: "event-checkout-1",
    action: "ATTEMPT_FAILED",
    outcome: "TECHNICAL_FAILURE",
    occurredAt: "2026-08-23T00:00:00.000Z",
    scope: tenantScope("tenant-a"),
    checkoutId: "checkout-1",
    correlationId: "correlation-1",
    provider: "provider-a",
    method: "card",
    durationMs: 1200,
  });

  assert.equal(event.metadata.outcome, "TECHNICAL_FAILURE");
  assert.equal(event.severity, "RED_FLAG");
});
