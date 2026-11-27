import assert from "node:assert/strict";
import { test } from "vitest";

import { createMoney } from "../../lib/foundation/commerce/core.ts";
import {
  PaymentOrchestrationService,
  PaymentProviderAdmissionError,
  PaymentProviderRegistry,
} from "../../lib/foundation/commerce/payment-runtime.ts";
import {
  controlPlaneCanonicalRegistry,
  stripeProviderManifest,
} from "../../lib/foundation/fafo-composition.ts";
import { canonicalModuleId, MODULE_HEALTH_STATES } from "../../lib/foundation/modules.ts";
import { paypalModuleManifest } from "../../lib/integrations/paypal/index.ts";
import {
  STRIPE_CAPABILITIES,
  stripeCapabilityIsAdmittedFromDurable,
  stripeModuleManifest,
} from "../../lib/integrations/stripe/index.ts";

const TENANT = "tenant-a";

const durable = (moduleId, capabilityId, overrides = {}) => {
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  const freshUntil = new Date(Date.now() + 60_000).toISOString();
  return {
    moduleId,
    canonicalModuleId: moduleId,
    capabilityId,
    tenantId: TENANT,
    state: "HEALTHY",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: observedAt,
    version: 1,
    evidence: {
      evidenceRef: `health://${moduleId}/${TENANT}/${capabilityId}`,
      observedAt,
      freshUntil,
      implementationRef: `test://${moduleId}`,
      requiredDependenciesHealthy: true,
      dependencyAssessmentRef: `test://${moduleId}/dependencies`,
      dependenciesAssessedAt: observedAt,
      decisionServiceRef: "service:test",
    },
    ...overrides,
  };
};

class FakeHealth {
  constructor(stripeHealth = ({ capabilityId }) => durable("NRDC-MOD-0031", capabilityId)) {
    this.stripeHealth = stripeHealth;
  }

  lookups = [];
  legacyReads = [];
  transitions = [];

  async currentIfPresent(moduleId, tenantId, capabilityId) {
    this.lookups.push({ moduleId, tenantId, capabilityId });
    if (moduleId === "NRDC-MOD-0030") return durable(moduleId, capabilityId);
    if (moduleId === "NRDC-MOD-0031") {
      return this.stripeHealth({ moduleId, tenantId, capabilityId });
    }
    return null;
  }

  async current(moduleId, tenantId) {
    this.legacyReads.push({ moduleId, tenantId });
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

  async createPayment(input) { this.calls.push(["createPayment", input]); return input; }
  async createPaymentAttempt(input) {
    this.calls.push(["createPaymentAttempt", input]);
    this.attempt = Object.fromEntries(Object.entries(input).filter(([key]) => key !== "event"));
    return this.attempt;
  }
  async getPaymentAttempt(tenantId, id) {
    this.calls.push(["getPaymentAttempt", { tenantId, id }]);
    return this.attempt?.tenantId === tenantId && this.attempt.id === id ? this.attempt : null;
  }
  async applyPaymentAttemptEvidence(input) { this.calls.push(["evidence", input]); return "APPLIED"; }
  async appendEvent(input) { this.calls.push(["event", input]); return true; }
}

const attempt = (provider = "stripe") => ({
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

const fakeAdapter = (provider, calls, failure) => ({
  provider,
  async authorize(input) { calls.push([provider, "authorize", input]); if (failure) throw failure; return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async capture(input) { calls.push([provider, "capture", input]); return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async reconcileAuthorization(input) { calls.push([provider, "reconcileAuthorization", input]); return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async reconcileCapture(input) { calls.push([provider, "reconcileCapture", input]); return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
});

const fixture = ({ stripeHealth, storedAttempt, includePayPal = false, stripeFailure } = {}) => {
  const health = new FakeHealth(stripeHealth);
  const persistence = new FakePersistence(storedAttempt);
  const providerCalls = [];
  const ops = { calls: [], async ingest(event) { this.calls.push(event); return null; } };
  const registrations = [{
    manifest: stripeModuleManifest,
    adapter: fakeAdapter("stripe", providerCalls, stripeFailure),
    admission: ({ tenantId, capability }) => stripeCapabilityIsAdmittedFromDurable(
      health,
      tenantId,
      capability,
      { registered: true, configured: true },
    ),
  }];
  if (includePayPal) registrations.push({
    manifest: paypalModuleManifest,
    adapter: fakeAdapter("paypal", providerCalls),
  });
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

test("canonical MOD-0031 identity is tenant-scoped, provider-bound, and subordinate to MOD-0030", () => {
  assert.equal(stripeProviderManifest.id, "NRDC-MOD-0031");
  assert.deepEqual(stripeProviderManifest.aliases, ["stripe-payments"]);
  assert.equal(stripeProviderManifest.scope, "TENANT");
  assert.deepEqual(stripeProviderManifest.implementation, {
    type: "ADAPTER",
    providerBinding: { kind: "PROVIDER_BOUND", provider: "stripe" },
  });
  assert.deepEqual(stripeProviderManifest.capabilities, STRIPE_CAPABILITIES);
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "stripe-payments"), "NRDC-MOD-0031");
  const dependencies = Object.fromEntries(stripeProviderManifest.dependencies.map(
    ({ moduleId, classification }) => [moduleId, classification],
  ));
  assert.equal(dependencies["NRDC-MOD-0030"], "REQUIRED");
  assert.equal(dependencies["NRDC-MOD-0006"], "REQUIRED");
  assert.equal(dependencies["NRDC-MOD-0029"], "REQUIRED");
});

test("exact fresh healthy Stripe capabilities admit independently", async () => {
  for (const capability of STRIPE_CAPABILITIES) {
    const repository = { currentIfPresent: async () => durable("NRDC-MOD-0031", capability) };
    assert.equal(await stripeCapabilityIsAdmittedFromDurable(
      repository,
      TENANT,
      capability,
      { registered: true, configured: true },
    ), true, capability);
  }
});

test("missing, stale, nonhealthy, wrong-scope, and unqualified Stripe health deny without creation", async () => {
  const capability = "commerce.payment-authorization";
  const cases = [
    ["missing", null],
    ["wrong tenant", durable("NRDC-MOD-0031", capability, { tenantId: "tenant-b" })],
    ["wrong module", durable("NRDC-MOD-0032", capability)],
    ["wrong capability", durable("NRDC-MOD-0031", "commerce.payment-capture")],
    ["stale", durable("NRDC-MOD-0031", capability, { evidence: { ...durable("NRDC-MOD-0031", capability).evidence, freshUntil: new Date(Date.now() - 1_000).toISOString() } })],
    ["dependencies", durable("NRDC-MOD-0031", capability, { evidence: { ...durable("NRDC-MOD-0031", capability).evidence, requiredDependenciesHealthy: false } })],
    ["disabled", durable("NRDC-MOD-0031", capability, { operationalState: "DISABLED" })],
  ];
  for (const state of MODULE_HEALTH_STATES.filter((value) => value !== "HEALTHY")) {
    cases.push([state, durable("NRDC-MOD-0031", capability, { state })]);
  }
  for (const [label, value] of cases) {
    let reads = 0;
    const repository = { currentIfPresent: async () => { reads += 1; return value; } };
    assert.equal(await stripeCapabilityIsAdmittedFromDurable(
      repository,
      TENANT,
      capability,
      { registered: true, configured: true },
    ), false, label);
    assert.equal(reads, 1, label);
  }
  const healthy = { currentIfPresent: async () => durable("NRDC-MOD-0031", capability) };
  assert.equal(await stripeCapabilityIsAdmittedFromDurable(healthy, TENANT, capability, { registered: false, configured: true }), false);
  assert.equal(await stripeCapabilityIsAdmittedFromDurable(healthy, TENANT, capability, { registered: true, configured: false }), false);
});

test("MOD-0030 then exact MOD-0031 admission precede Stripe authorization, capture, and reconciliation", async () => {
  const authorization = fixture();
  await authorization.service.authorize(authorizationInput());
  assert.deepEqual(authorization.health.lookups.slice(0, 2).map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [
    ["NRDC-MOD-0030", "commerce.payment-authorization"],
    ["NRDC-MOD-0031", "commerce.payment-authorization"],
  ]);
  assert.deepEqual(authorization.providerCalls.map(([, operation]) => operation), ["authorize"]);
  assert.equal(authorization.health.legacyReads.length, 0);

  const capture = fixture({ storedAttempt: attempt() });
  await capture.service.capture(captureInput());
  assert.deepEqual(capture.health.lookups.slice(0, 2).map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [
    ["NRDC-MOD-0030", "commerce.payment-capture"],
    ["NRDC-MOD-0031", "commerce.payment-capture"],
  ]);
  assert.deepEqual(capture.providerCalls.map(([, operation]) => operation), ["capture"]);

  const reconciliation = fixture({ storedAttempt: attempt() });
  await reconciliation.service.reconcileCapture(captureInput());
  assert.deepEqual(reconciliation.health.lookups.slice(0, 2).map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [
    ["NRDC-MOD-0030", "commerce.payment-reconciliation"],
    ["NRDC-MOD-0031", "commerce.payment-reconciliation"],
  ]);
  assert.deepEqual(reconciliation.providerCalls.map(([, operation]) => operation), ["reconcileCapture"]);
});

test("Stripe denial for each economic capability has zero side effects and never falls back", async () => {
  const operations = [
    ["authorization", (service) => service.authorize(authorizationInput())],
    ["capture", (service) => service.capture(captureInput())],
    ["reconciliation", (service) => service.reconcileCapture(captureInput())],
  ];
  for (const [label, operation] of operations) {
    const denied = fixture({
      stripeHealth: () => null,
      storedAttempt: attempt(),
      includePayPal: true,
    });
    await assert.rejects(operation(denied.service), PaymentProviderAdmissionError, label);
    assert.equal(denied.providerCalls.length, 0, label);
    assert.equal(denied.persistence.calls.length, 0, label);
    assert.equal(denied.ops.calls.length, 0, label);
    assert.equal(denied.health.legacyReads.length, 0, label);
    assert.equal(denied.health.transitions.length, 0, label);
  }
});

test("missing Stripe and Stripe failure never invoke PayPal", async () => {
  const providerCalls = [];
  const health = new FakeHealth();
  const persistence = new FakePersistence();
  const paypalOnly = new PaymentOrchestrationService(
    new PaymentProviderRegistry([{
      manifest: paypalModuleManifest,
      adapter: fakeAdapter("paypal", providerCalls),
    }]),
    persistence,
    health,
    { ingest: async () => null },
  );
  await assert.rejects(paypalOnly.authorize(authorizationInput()), /not registered/);
  assert.equal(providerCalls.length, 0);
  assert.equal(persistence.calls.length, 0);

  const failure = new Error("stripe failed");
  const failing = fixture({ includePayPal: true, stripeFailure: failure });
  await assert.rejects(failing.service.authorize(authorizationInput()), failure);
  assert.deepEqual(failing.providerCalls.map(([provider]) => provider), ["stripe"]);
});

test("authorization reconciliation without a provider reference requires both Stripe capabilities", async () => {
  const allowed = new Set(["commerce.payment-reconciliation"]);
  const reconciliation = fixture({
    stripeHealth: ({ capabilityId }) => allowed.has(capabilityId)
      ? durable("NRDC-MOD-0031", capabilityId)
      : null,
    storedAttempt: attempt(),
  });
  await assert.rejects(
    reconciliation.service.reconcileAuthorization(authorizationInput()),
    PaymentProviderAdmissionError,
  );
  assert.deepEqual(reconciliation.health.lookups.map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [
    ["NRDC-MOD-0030", "commerce.payment-reconciliation"],
    ["NRDC-MOD-0030", "commerce.payment-authorization"],
    ["NRDC-MOD-0031", "commerce.payment-reconciliation"],
    ["NRDC-MOD-0031", "commerce.payment-authorization"],
  ]);
  assert.equal(reconciliation.providerCalls.length, 0);
  assert.equal(reconciliation.persistence.calls.length, 0);
});
