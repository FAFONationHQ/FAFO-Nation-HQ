import assert from "node:assert/strict";
import { test } from "vitest";

import { createMoney } from "../../lib/foundation/commerce/core.ts";
import {
  PaymentOrchestrationAdmissionError,
  PaymentOrchestrationService,
  PaymentProviderRegistry,
} from "../../lib/foundation/commerce/payment-runtime.ts";
import { paypalModuleManifest } from "../../lib/integrations/paypal/index.ts";
import { stripeModuleManifest } from "../../lib/integrations/stripe/index.ts";

const TENANT = "tenant-a";

const durableHealth = (capabilityId, overrides = {}) => {
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  const freshUntil = new Date(Date.now() + 60_000).toISOString();
  return {
    moduleId: "NRDC-MOD-0030",
    canonicalModuleId: "NRDC-MOD-0030",
    capabilityId,
    tenantId: TENANT,
    state: "HEALTHY",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: observedAt,
    version: 1,
    evidence: {
      evidenceRef: `health://${TENANT}/${capabilityId}`,
      observedAt,
      freshUntil,
      implementationRef: "test://mod-0030-runtime",
      requiredDependenciesHealthy: true,
      dependencyAssessmentRef: "test://dependencies",
      dependenciesAssessedAt: observedAt,
      decisionServiceRef: "service:test",
    },
    ...overrides,
  };
};

class FakeHealth {
  constructor(resolve = ({ capabilityId }) => durableHealth(capabilityId)) {
    this.resolve = resolve;
  }

  lookups = [];
  providerLookups = [];
  transitions = [];

  async currentIfPresent(moduleId, tenantId, capabilityId) {
    this.lookups.push({ moduleId, tenantId, capabilityId });
    return this.resolve({ moduleId, tenantId, capabilityId });
  }

  async current(moduleId, tenantId) {
    this.providerLookups.push({ moduleId, tenantId });
    return { moduleId, tenantId, state: "ACTIVE", initiatedBy: "SYSTEM", changedAt: new Date().toISOString() };
  }

  async transition(next) {
    this.transitions.push(next);
    return next;
  }
}

class FakePersistence {
  constructor(attempt) {
    this.attempt = attempt;
  }

  calls = [];

  async createPayment(input) {
    this.calls.push(["createPayment", input]);
    return input;
  }

  async createPaymentAttempt(input) {
    this.calls.push(["createPaymentAttempt", input]);
    const attempt = Object.fromEntries(
      Object.entries(input).filter(([key]) => key !== "event"),
    );
    this.attempt = attempt;
    return attempt;
  }

  async getPaymentAttempt(tenantId, id) {
    this.calls.push(["getPaymentAttempt", { tenantId, id }]);
    return this.attempt?.tenantId === tenantId && this.attempt.id === id ? this.attempt : null;
  }

  async applyPaymentAttemptEvidence(input) {
    this.calls.push(["applyPaymentAttemptEvidence", input]);
    return "APPLIED";
  }

  async appendEvent(input) {
    this.calls.push(["appendEvent", input]);
    return true;
  }
}

const storedAttempt = (provider = "stripe") => ({
  tenantId: TENANT,
  id: "attempt-a",
  paymentId: "payment-a",
  checkoutId: "checkout-a",
  sequence: 1,
  provider,
  method: provider === "stripe" ? "card" : "paypal-wallet",
  origin: "INITIAL",
  state: "AUTHORIZED",
  providerRef: "provider-ref-a",
  idempotencyKey: "attempt-a",
  reconciliation: "PENDING",
});

const authorizationInput = (provider = "stripe") => ({
  tenantId: TENANT,
  paymentId: "payment-a",
  checkoutId: "checkout-a",
  attemptId: "attempt-a",
  sequence: 1,
  provider,
  method: provider === "stripe" ? "card" : "paypal-wallet",
  origin: "INITIAL",
  amount: createMoney(2500, "CAD"),
  paymentMethodReference: "payment-method-a",
  idempotencyKey: "attempt-a:authorize",
  occurredAt: new Date().toISOString(),
});

const captureInput = (provider = "stripe") => ({
  tenantId: TENANT,
  paymentId: "payment-a",
  attemptId: "attempt-a",
  provider,
  providerReference: "provider-ref-a",
  idempotencyKey: "attempt-a:capture",
  occurredAt: new Date().toISOString(),
});

const adapter = (provider, calls) => ({
  provider,
  async authorize(input) {
    calls.push([provider, "authorize", input]);
    return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" };
  },
  async reconcileAuthorization(input) {
    calls.push([provider, "reconcileAuthorization", input]);
    return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" };
  },
  async capture(input) {
    calls.push([provider, "capture", input]);
    return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" };
  },
  async reconcileCapture(input) {
    calls.push([provider, "reconcileCapture", input]);
    return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" };
  },
});

const serviceFixture = ({ health = new FakeHealth(), provider = "stripe", both = false, attempt } = {}) => {
  const providerCalls = [];
  const persistence = new FakePersistence(attempt);
  const ops = { calls: [], async ingest(event) { this.calls.push(event); return null; } };
  const registrations = provider === "paypal"
    ? [{ manifest: paypalModuleManifest, adapter: adapter("paypal", providerCalls), admission: async () => true }]
    : [
        { manifest: stripeModuleManifest, adapter: adapter("stripe", providerCalls), admission: async () => true },
        ...(both ? [{ manifest: paypalModuleManifest, adapter: adapter("paypal", providerCalls), admission: async () => true }] : []),
      ];
  return {
    service: new PaymentOrchestrationService(
      new PaymentProviderRegistry(registrations),
      persistence,
      health,
      ops,
    ),
    health,
    persistence,
    providerCalls,
    ops,
  };
};

test("authorization, capture, and reconciliation admit before the explicitly selected provider", async () => {
  const authorization = serviceFixture({ both: true });
  await authorization.service.authorize(authorizationInput("stripe"));
  assert.deepEqual(authorization.health.lookups.map(({ capabilityId }) => capabilityId), ["commerce.payment-authorization"]);
  assert.deepEqual(authorization.providerCalls.map(([provider, operation]) => [provider, operation]), [["stripe", "authorize"]]);

  const capture = serviceFixture({ both: true, attempt: storedAttempt("paypal") });
  await capture.service.capture(captureInput("paypal"));
  assert.deepEqual(capture.health.lookups.map(({ capabilityId }) => capabilityId), ["commerce.payment-capture"]);
  assert.deepEqual(capture.providerCalls.map(([provider, operation]) => [provider, operation]), [["paypal", "capture"]]);

  const authorizationReconciliation = serviceFixture({ attempt: storedAttempt() });
  await authorizationReconciliation.service.reconcileAuthorization(authorizationInput(), "provider-ref-a");
  assert.deepEqual(authorizationReconciliation.health.lookups.map(({ capabilityId }) => capabilityId), ["commerce.payment-reconciliation"]);
  assert.deepEqual(authorizationReconciliation.providerCalls.map(([, operation]) => operation), ["reconcileAuthorization"]);

  const captureReconciliation = serviceFixture({ attempt: storedAttempt() });
  await captureReconciliation.service.reconcileCapture(captureInput());
  assert.deepEqual(captureReconciliation.health.lookups.map(({ capabilityId }) => capabilityId), ["commerce.payment-reconciliation"]);
  assert.deepEqual(captureReconciliation.providerCalls.map(([, operation]) => operation), ["reconcileCapture"]);
  assert.equal(captureReconciliation.persistence.calls.some(([kind]) => kind === "createPaymentAttempt"), false);
});

test("missing or non-admissible MOD-0030 health denies with zero economic side effects", async () => {
  const cases = [
    ["missing", () => null],
    ["unhealthy", ({ capabilityId }) => durableHealth(capabilityId, { state: "DEGRADED" })],
    ["wrong tenant", ({ capabilityId }) => durableHealth(capabilityId, { tenantId: "tenant-b" })],
    ["wrong module", ({ capabilityId }) => durableHealth(capabilityId, { canonicalModuleId: "NRDC-MOD-0031" })],
    ["wrong capability", () => durableHealth("commerce.payment-capture")],
    ["disabled", ({ capabilityId }) => durableHealth(capabilityId, { operationalState: "DISABLED" })],
    ["dependencies", ({ capabilityId }) => durableHealth(capabilityId, {
      evidence: { ...durableHealth(capabilityId).evidence, requiredDependenciesHealthy: false },
    })],
    ["stale", ({ capabilityId }) => durableHealth(capabilityId, {
      evidence: { ...durableHealth(capabilityId).evidence, freshUntil: new Date(Date.now() - 1_000).toISOString() },
    })],
  ];

  for (const [label, resolve] of cases) {
    const fixture = serviceFixture({ health: new FakeHealth(resolve) });
    await assert.rejects(
      fixture.service.authorize(authorizationInput()),
      PaymentOrchestrationAdmissionError,
      label,
    );
    assert.equal(fixture.providerCalls.length, 0, label);
    assert.equal(fixture.persistence.calls.length, 0, label);
    assert.equal(fixture.ops.calls.length, 0, label);
    assert.equal(fixture.health.providerLookups.length, 0, label);
    assert.equal(fixture.health.transitions.length, 0, label);
  }
});

test("provider health or provider composition cannot establish MOD-0030 admission", async () => {
  const health = new FakeHealth(({ capabilityId }) => ({
    ...durableHealth(capabilityId),
    moduleId: "stripe-payments",
    canonicalModuleId: "NRDC-MOD-0031",
  }));
  const fixture = serviceFixture({ health, both: true });
  await assert.rejects(fixture.service.authorize(authorizationInput()), PaymentOrchestrationAdmissionError);
  assert.equal(fixture.providerCalls.length, 0);
  assert.equal(fixture.persistence.calls.length, 0);
});

test("authorization reconciliation without provider evidence also requires authorization admission", async () => {
  const health = new FakeHealth(({ capabilityId }) => capabilityId === "commerce.payment-reconciliation"
    ? durableHealth(capabilityId)
    : null);
  const fixture = serviceFixture({ health, attempt: storedAttempt() });
  await assert.rejects(
    fixture.service.reconcileAuthorization(authorizationInput()),
    PaymentOrchestrationAdmissionError,
  );
  assert.deepEqual(health.lookups.map(({ capabilityId }) => capabilityId), [
    "commerce.payment-reconciliation",
    "commerce.payment-authorization",
  ]);
  assert.equal(fixture.providerCalls.length, 0);
  assert.equal(fixture.persistence.calls.length, 0);
});

test("provider composition supports stripe, PayPal, both, and neither without fallback", async () => {
  const stripeOnly = serviceFixture();
  assert.equal(stripeOnly.service.registry.require("stripe").manifest.id, "stripe-payments");
  assert.throws(() => stripeOnly.service.registry.require("paypal"), /not registered/);

  const paypalOnly = serviceFixture({ provider: "paypal" });
  assert.equal(paypalOnly.service.registry.require("paypal").manifest.id, "paypal-payments");
  assert.throws(() => paypalOnly.service.registry.require("stripe"), /not registered/);

  const both = serviceFixture({ both: true });
  assert.equal(both.service.registry.manifests().length, 2);

  const none = new PaymentProviderRegistry([]);
  assert.equal(none.manifests().length, 0);
  assert.throws(() => none.require("stripe"), /not registered/);

  const calls = [];
  const failingStripe = {
    ...adapter("stripe", calls),
    async authorize() { calls.push(["stripe", "authorize"]); throw new Error("stripe failed"); },
  };
  const paypal = adapter("paypal", calls);
  const health = new FakeHealth();
  const persistence = new FakePersistence();
  const service = new PaymentOrchestrationService(
    new PaymentProviderRegistry([
      { manifest: stripeModuleManifest, adapter: failingStripe, admission: async () => true },
      { manifest: paypalModuleManifest, adapter: paypal, admission: async () => true },
    ]),
    persistence,
    health,
    { ingest: async () => null },
  );
  await assert.rejects(service.authorize(authorizationInput("stripe")), /stripe failed/);
  assert.deepEqual(calls, [["stripe", "authorize"]]);
});

test("runtime admission uses non-creating MOD-0030 lookup without legacy Stripe health", async () => {
  const fixture = serviceFixture();
  await fixture.service.authorize(authorizationInput());
  assert.deepEqual(fixture.health.lookups, [{
    moduleId: "NRDC-MOD-0030",
    tenantId: TENANT,
    capabilityId: "commerce.payment-authorization",
  }]);
  assert.equal(fixture.health.providerLookups.length, 0);
});
