import assert from "node:assert/strict";
import { test } from "vitest";

import { createMoney } from "../../lib/foundation/commerce/core.ts";
import { PaymentOrchestrationService, PaymentProviderAdmissionError, PaymentProviderRegistry } from "../../lib/foundation/commerce/payment-runtime.ts";
import { controlPlaneCanonicalRegistry, paypalProviderManifest } from "../../lib/foundation/fafo-composition.ts";
import { canonicalModuleId, MODULE_HEALTH_STATES } from "../../lib/foundation/modules.ts";
import { PAYPAL_ECONOMIC_CAPABILITIES, paypalEconomicCapabilityIsAdmittedFromDurable, paypalModuleManifest } from "../../lib/integrations/paypal/index.ts";
import { stripeModuleManifest } from "../../lib/integrations/stripe/index.ts";

const TENANT = "tenant-a";
const durable = (moduleId, capabilityId, overrides = {}) => {
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  return {
    moduleId, canonicalModuleId: moduleId, capabilityId, tenantId: TENANT,
    state: "HEALTHY", operationalState: "ENABLED", initiatedBy: "SYSTEM",
    changedAt: observedAt, version: 1,
    evidence: {
      evidenceRef: `health://${moduleId}/${capabilityId}`,
      observedAt,
      freshUntil: new Date(Date.now() + 60_000).toISOString(),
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
  constructor(paypalHealth = ({ capabilityId }) => durable("NRDC-MOD-0032", capabilityId)) { this.paypalHealth = paypalHealth; }
  lookups = []; legacyReads = []; transitions = [];
  async currentIfPresent(moduleId, tenantId, capabilityId) {
    this.lookups.push({ moduleId, tenantId, capabilityId });
    if (moduleId === "NRDC-MOD-0030") return durable(moduleId, capabilityId);
    if (moduleId === "NRDC-MOD-0032") return this.paypalHealth({ moduleId, tenantId, capabilityId });
    return null;
  }
  async current(moduleId, tenantId) {
    this.legacyReads.push({ moduleId, tenantId });
    return { moduleId, tenantId, state: "ACTIVE", initiatedBy: "SYSTEM", changedAt: new Date().toISOString() };
  }
  async transition(next) { this.transitions.push(next); return next; }
}

class FakePersistence {
  constructor(attempt) { this.attempt = attempt; }
  calls = [];
  async createPayment(input) { this.calls.push(["createPayment", input]); return input; }
  async createPaymentAttempt(input) { this.calls.push(["createPaymentAttempt", input]); this.attempt = { ...input }; delete this.attempt.event; return this.attempt; }
  async getPaymentAttempt(tenantId, id) { this.calls.push(["getPaymentAttempt", { tenantId, id }]); return this.attempt?.tenantId === tenantId && this.attempt.id === id ? this.attempt : null; }
  async applyPaymentAttemptEvidence(input) { this.calls.push(["evidence", input]); return "APPLIED"; }
  async appendEvent(input) { this.calls.push(["event", input]); return true; }
}

const attempt = () => ({ tenantId: TENANT, id: "attempt-a", paymentId: "payment-a", checkoutId: "checkout-a", sequence: 1, provider: "paypal", method: "paypal-wallet", origin: "INITIAL", state: "AUTHORIZED", providerRef: "provider-ref-a", idempotencyKey: "attempt-a", reconciliation: "PENDING" });
const authorizationInput = (provider = "paypal") => ({ tenantId: TENANT, paymentId: "payment-a", checkoutId: "checkout-a", attemptId: "attempt-a", sequence: 1, provider, method: provider === "paypal" ? "paypal-wallet" : "card", origin: "INITIAL", amount: createMoney(2500, "CAD"), paymentMethodReference: "payment-method-a", idempotencyKey: "attempt-a:authorize", occurredAt: new Date().toISOString() });
const captureInput = () => ({ tenantId: TENANT, paymentId: "payment-a", attemptId: "attempt-a", provider: "paypal", providerReference: "provider-ref-a", idempotencyKey: "attempt-a:capture", occurredAt: new Date().toISOString() });
const adapter = (provider, calls, failure) => ({
  provider,
  async authorize(input) { calls.push([provider, "authorize", input]); if (failure) throw failure; return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async capture(input) { calls.push([provider, "capture", input]); return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async reconcileAuthorization(input) { calls.push([provider, "reconcileAuthorization", input]); return { state: "AUTHORIZED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
  async reconcileCapture(input) { calls.push([provider, "reconcileCapture", input]); return { state: "CAPTURED", providerReference: "provider-ref-a", reconciliation: "FINAL" }; },
});

const fixture = ({ paypalHealth, storedAttempt, stripe = false, failure } = {}) => {
  const health = new FakeHealth(paypalHealth); const persistence = new FakePersistence(storedAttempt); const calls = []; const ops = { calls: [], async ingest(event) { this.calls.push(event); return null; } };
  const registrations = [{ manifest: paypalModuleManifest, adapter: adapter("paypal", calls, failure), admission: ({ tenantId, capability }) => paypalEconomicCapabilityIsAdmittedFromDurable(health, tenantId, capability, { registered: true, configured: true }) }];
  if (stripe) registrations.push({ manifest: stripeModuleManifest, adapter: adapter("stripe", calls), admission: async () => true });
  return { service: new PaymentOrchestrationService(new PaymentProviderRegistry(registrations), persistence, health, ops), persistence, health, calls, ops };
};

test("canonical MOD-0032 identity is tenant-scoped, PayPal-bound, and subordinate to MOD-0030", () => {
  assert.equal(paypalProviderManifest.id, "NRDC-MOD-0032");
  assert.deepEqual(paypalProviderManifest.aliases, ["paypal-payments"]);
  assert.equal(paypalProviderManifest.scope, "TENANT");
  assert.deepEqual(paypalProviderManifest.implementation, { type: "ADAPTER", providerBinding: { kind: "PROVIDER_BOUND", provider: "paypal" } });
  assert.deepEqual(paypalProviderManifest.capabilities.slice(0, 3), PAYPAL_ECONOMIC_CAPABILITIES);
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "paypal-payments"), "NRDC-MOD-0032");
  const dependencies = Object.fromEntries(paypalProviderManifest.dependencies.map(({ moduleId, classification }) => [moduleId, classification]));
  assert.equal(dependencies["NRDC-MOD-0030"], "REQUIRED"); assert.equal(dependencies["NRDC-MOD-0006"], "REQUIRED"); assert.equal(dependencies["NRDC-MOD-0029"], "REQUIRED");
});

test("exact fresh healthy PayPal economic capabilities admit independently", async () => {
  for (const capability of PAYPAL_ECONOMIC_CAPABILITIES) assert.equal(await paypalEconomicCapabilityIsAdmittedFromDurable({ currentIfPresent: async () => durable("NRDC-MOD-0032", capability) }, TENANT, capability, { registered: true, configured: true }), true, capability);
});

test("missing, malformed, stale, nonhealthy, and wrong-scope PayPal evidence deny non-creating", async () => {
  const capability = "commerce.payment-authorization";
  const cases = [null, durable("NRDC-MOD-0032", capability, { tenantId: "tenant-b" }), durable("NRDC-MOD-0031", capability), durable("NRDC-MOD-0032", "commerce.payment-capture"), durable("NRDC-MOD-0032", capability, { version: undefined }), durable("NRDC-MOD-0032", capability, { evidence: { ...durable("NRDC-MOD-0032", capability).evidence, freshUntil: new Date(Date.now() - 1_000).toISOString() } }), durable("NRDC-MOD-0032", capability, { evidence: { ...durable("NRDC-MOD-0032", capability).evidence, requiredDependenciesHealthy: false } }), durable("NRDC-MOD-0032", capability, { operationalState: "DISABLED" })];
  for (const state of MODULE_HEALTH_STATES.filter((value) => value !== "HEALTHY")) cases.push(durable("NRDC-MOD-0032", capability, { state }));
  for (const value of cases) { let reads = 0; assert.equal(await paypalEconomicCapabilityIsAdmittedFromDurable({ currentIfPresent: async () => { reads += 1; return value; } }, TENANT, capability, { registered: true, configured: true }), false); assert.equal(reads, 1); }
  const healthy = { currentIfPresent: async () => durable("NRDC-MOD-0032", capability) };
  assert.equal(await paypalEconomicCapabilityIsAdmittedFromDurable(healthy, TENANT, capability, { registered: false, configured: true }), false);
  assert.equal(await paypalEconomicCapabilityIsAdmittedFromDurable(healthy, TENANT, capability, { registered: true, configured: false }), false);
});

test("MOD-0030 then MOD-0032 admission precede PayPal authorization, capture, and reconciliation", async () => {
  const checks = [
    ["commerce.payment-authorization", fixture(), (service) => service.authorize(authorizationInput()), "authorize"],
    ["commerce.payment-capture", fixture({ storedAttempt: attempt() }), (service) => service.capture(captureInput()), "capture"],
    ["commerce.payment-reconciliation", fixture({ storedAttempt: attempt() }), (service) => service.reconcileCapture(captureInput()), "reconcileCapture"],
  ];
  for (const [capability, value, operation, expected] of checks) { await operation(value.service); assert.deepEqual(value.health.lookups.slice(0, 2).map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [["NRDC-MOD-0030", capability], ["NRDC-MOD-0032", capability]]); assert.deepEqual(value.calls.map(([, name]) => name), [expected]); assert.equal(value.health.legacyReads.length, 0); }
});

test("denied PayPal capabilities have zero side effects and never fall back to Stripe", async () => {
  const operations = [[(service) => service.authorize(authorizationInput())], [(service) => service.capture(captureInput())], [(service) => service.reconcileCapture(captureInput())]];
  for (const [operation] of operations) { const denied = fixture({ paypalHealth: () => null, storedAttempt: attempt(), stripe: true }); await assert.rejects(operation(denied.service), PaymentProviderAdmissionError); assert.equal(denied.calls.length, 0); assert.equal(denied.persistence.calls.length, 0); assert.equal(denied.ops.calls.length, 0); assert.equal(denied.health.legacyReads.length, 0); assert.equal(denied.health.transitions.length, 0); }
});

test("missing or failing PayPal never invokes Stripe", async () => {
  const calls = []; const persistence = new FakePersistence(); const health = new FakeHealth();
  const stripeOnly = new PaymentOrchestrationService(new PaymentProviderRegistry([{ manifest: stripeModuleManifest, adapter: adapter("stripe", calls), admission: async () => true }]), persistence, health, { ingest: async () => null });
  await assert.rejects(stripeOnly.authorize(authorizationInput()), /not registered/); assert.equal(calls.length, 0); assert.equal(persistence.calls.length, 0);
  const failing = fixture({ stripe: true, failure: new Error("paypal failed") }); await assert.rejects(failing.service.authorize(authorizationInput()), /paypal failed/); assert.deepEqual(failing.calls.map(([provider]) => provider), ["paypal"]);
});

test("authorization reconciliation without provider reference requires both PayPal capabilities", async () => {
  const value = fixture({ paypalHealth: ({ capabilityId }) => capabilityId === "commerce.payment-reconciliation" ? durable("NRDC-MOD-0032", capabilityId) : null, storedAttempt: attempt() });
  await assert.rejects(value.service.reconcileAuthorization(authorizationInput()), PaymentProviderAdmissionError);
  assert.deepEqual(value.health.lookups.map(({ moduleId, capabilityId }) => [moduleId, capabilityId]), [["NRDC-MOD-0030", "commerce.payment-reconciliation"], ["NRDC-MOD-0030", "commerce.payment-authorization"], ["NRDC-MOD-0032", "commerce.payment-reconciliation"], ["NRDC-MOD-0032", "commerce.payment-authorization"]]);
  assert.equal(value.calls.length, 0); assert.equal(value.persistence.calls.length, 0);
});
