import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "vitest";

import { createCommerceRuntime } from "../../lib/commerce-runtime.ts";
import { createMoney } from "../../lib/foundation/commerce/core.ts";
import {
  PaymentOrchestrationService,
  PaymentProviderAdmissionError,
  PaymentProviderRegistry,
} from "../../lib/foundation/commerce/payment-runtime.ts";
import { defineModuleManifest, ModuleCompositionError } from "../../lib/foundation/modules.ts";
import { paypalModuleManifest } from "../../lib/integrations/paypal/index.ts";
import { stripeModuleManifest } from "../../lib/integrations/stripe/index.ts";

class FakePersistence {
  payments = new Map();
  attempts = new Map();
  events = new Map();
  createPaymentAttemptCalls = 0;

  async createPayment(input) {
    const existing = this.payments.get(input.id);
    if (existing) return existing;
    this.payments.set(input.id, input);
    return input;
  }

  async createPaymentAttempt(input) {
    this.createPaymentAttemptCalls += 1;
    const existing = this.attempts.get(input.id);
    if (existing) return existing;
    const { event, ...attempt } = input;
    this.attempts.set(input.id, attempt);
    await this.appendEvent(event);
    return attempt;
  }

  async getPaymentAttempt(tenantId, id) {
    const attempt = this.attempts.get(id);
    return attempt?.tenantId === tenantId ? attempt : null;
  }

  async applyPaymentAttemptEvidence(input) {
    if (this.events.has(input.canonicalEvent.eventId)) return "DUPLICATE";
    const attempt = this.attempts.get(input.attemptId);
    assert.equal(attempt.tenantId, input.tenantId);
    this.attempts.set(input.attemptId, {
      ...attempt,
      state: input.state,
      providerRef: input.providerReference ?? attempt.providerRef,
      reconciliation: input.reconciliation,
    });
    if (input.paymentState) {
      this.payments.set(input.paymentId, {
        ...this.payments.get(input.paymentId),
        state: input.paymentState,
      });
    }
    await this.appendEvent(input.canonicalEvent);
    return "APPLIED";
  }

  async appendEvent(event) {
    if (this.events.has(event.eventId)) return false;
    this.events.set(event.eventId, event);
    return true;
  }
}

class FakeHealth {
  constructor(state = "ACTIVE") {
    this.state = state;
  }

  async current(moduleId, tenantId) {
    return {
      moduleId,
      tenantId,
      state: this.state,
      initiatedBy: "SYSTEM",
      changedAt: "2026-08-24T00:00:00.000Z",
    };
  }

  async currentIfPresent(moduleId, tenantId, capabilityId) {
    if (moduleId !== "NRDC-MOD-0030") return null;
    const observedAt = new Date(Date.now() - 60_000).toISOString();
    const freshUntil = new Date(Date.now() + 60_000).toISOString();
    return {
      moduleId,
      canonicalModuleId: moduleId,
      capabilityId,
      tenantId,
      state: "HEALTHY",
      operationalState: "ENABLED",
      initiatedBy: "SYSTEM",
      changedAt: observedAt,
      version: 1,
      evidence: {
        evidenceRef: `health://${tenantId}/${capabilityId}`,
        observedAt,
        freshUntil,
        implementationRef: "test://mod-0030",
        requiredDependenciesHealthy: true,
        dependencyAssessmentRef: "test://dependencies",
        dependenciesAssessedAt: observedAt,
        decisionServiceRef: "service:test",
      },
    };
  }

  async transition(next) {
    this.state = next.state;
    return next;
  }
}

class FakeOps {
  events = [];

  async ingest(event) {
    this.events.push(event);
    return event.severity === "GENERAL" ? null : {
      caseId: `ops:${event.eventId}`,
      sourceEventId: event.eventId,
      sourceModule: event.sourceModule,
      scope: event.scope,
      severity: event.severity,
      state: "OPEN",
    };
  }
}

const manifest = (id, required = ["payments"]) => defineModuleManifest({
  schemaVersion: 1,
  id,
  version: "1.0.0",
  lifecycle: "EXPERIMENTAL",
  scope: "TENANT",
  owner: { organization: "NRDC", package: `@nrdc/${id}`, source: `lib/${id}` },
  justificationRef: `test://${id}`,
  capabilities: [`commerce.${id}`],
  dependencies: { required },
  compatibility: { platform: ">=1.0.0" },
});

const authorizationInput = (overrides = {}) => ({
  tenantId: "tenant-a",
  paymentId: "payment-a",
  checkoutId: "checkout-a",
  attemptId: "attempt-a",
  sequence: 1,
  provider: "stripe",
  method: "card",
  origin: "INITIAL",
  amount: createMoney(2500, "CAD"),
  paymentMethodReference: "pm_test_reference",
  idempotencyKey: "payment-a:attempt-a:authorize",
  occurredAt: "2026-08-24T00:00:00.000Z",
  ...overrides,
});

test("application Commerce composition registers Stripe through the module registry", () => {
  const runtime = createCommerceRuntime({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: `sk_test_${randomUUID().replaceAll("-", "")}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${randomUUID().replaceAll("-", "")}`,
  });
  assert.equal(runtime.providers.require("stripe").manifest.id, stripeModuleManifest.id);
  assert.equal(runtime.providers.composition.enabled.has("payments"), true);
  assert.equal(runtime.providers.composition.enabled.has(stripeModuleManifest.id), true);
  assert.equal(runtime.payments.registry, runtime.providers);
});

test("payment registry rejects an enabled provider with a missing runtime dependency", () => {
  const adapter = { provider: "broken", authorize() {}, capture() {}, reconcileAuthorization() {}, reconcileCapture() {} };
  assert.throws(
    () => new PaymentProviderRegistry([{ manifest: manifest("broken-payments", ["missing-module"]), adapter }]),
    ModuleCompositionError,
  );
});

test("real orchestration emits authentication lifecycle without classifying interruption as abandonment", async () => {
  const persistence = new FakePersistence();
  const health = new FakeHealth();
  const ops = new FakeOps();
  let calls = 0;
  const adapter = {
    provider: "stripe",
    async authorize() {
      calls += 1;
      return { state: "REQUIRES_ACTION", providerReference: "pi_requires_action", reconciliation: "FINAL" };
    },
    async reconcileAuthorization() {
      calls += 1;
      return { state: "CANCELLED", providerReference: "pi_requires_action", reconciliation: "FINAL" };
    },
    async capture() { throw new Error("not used"); },
    async reconcileCapture() { throw new Error("not used"); },
  };
  const registry = new PaymentProviderRegistry([{
    manifest: stripeModuleManifest,
    adapter,
    admission: async () => true,
  }]);
  const service = new PaymentOrchestrationService(registry, persistence, health, ops);
  const input = authorizationInput();
  assert.equal((await service.authorize(input)).state, "REQUIRES_ACTION");
  assert.equal((await service.reconcileAuthorization(input, "pi_requires_action")).state, "CANCELLED");
  assert.equal(calls, 2);
  assert.equal(persistence.payments.size, 1);
  assert.equal(persistence.attempts.size, 1);
  const types = [...persistence.events.values()].map(({ eventType }) => eventType);
  assert.equal(types.includes("commerce.checkout.method_selected"), true);
  assert.equal(types.includes("commerce.checkout.attempt_started"), true);
  assert.equal(types.includes("commerce.checkout.authentication_started"), true);
  assert.equal(types.includes("commerce.checkout.authentication_interrupted"), true);
  assert.equal(types.some((type) => type.includes("abandoned")), false);
  assert.equal(types.some((type) => type.includes("technical_failure")), false);
  assert.equal(types.some((type) => type.includes("decline")), false);
  assert.equal(ops.events.length, 0);
});

test("authorization reconciliation reuses one attempt with different provider request identities", async () => {
  const persistence = new FakePersistence();
  const health = new FakeHealth();
  const ops = new FakeOps();
  const reconciliationKeys = [];
  const adapter = {
    provider: "paypal",
    async authorize() {
      return { state: "REQUIRES_ACTION", reconciliation: "FINAL" };
    },
    async reconcileAuthorization(input) {
      reconciliationKeys.push(input.idempotencyKey);
      return { state: "AUTHORIZED", providerReference: "provider-auth-a", reconciliation: "FINAL" };
    },
    async capture() { throw new Error("not used"); },
    async reconcileCapture() { throw new Error("not used"); },
  };
  const service = new PaymentOrchestrationService(
    new PaymentProviderRegistry([{ manifest: paypalModuleManifest, adapter, admission: async () => true }]),
    persistence,
    health,
    ops,
  );
  const input = authorizationInput({ provider: "paypal", method: "paypal-wallet" });
  await service.authorize(input);
  const [first, second] = await Promise.all([
    service.reconcileAuthorization({ ...input, idempotencyKey: "provider-request-a" }),
    service.reconcileAuthorization({ ...input, idempotencyKey: "provider-request-b" }),
  ]);
  assert.equal(first.state, "AUTHORIZED");
  assert.equal(second.state, "AUTHORIZED");
  assert.equal(persistence.createPaymentAttemptCalls, 1);
  assert.equal(persistence.attempts.size, 1);
  assert.equal(new Set(reconciliationKeys).size, 2);
});

test("contained provider refuses economic work while preserving the logical Commerce record", async () => {
  const persistence = new FakePersistence();
  const health = new FakeHealth("CONTAINED");
  const ops = new FakeOps();
  let economicCalls = 0;
  const adapter = {
    provider: "stripe",
    async authorize() { economicCalls += 1; throw new Error("must not run"); },
    async reconcileAuthorization() { economicCalls += 1; throw new Error("must not run"); },
    async capture() { economicCalls += 1; throw new Error("must not run"); },
    async reconcileCapture() { economicCalls += 1; throw new Error("must not run"); },
  };
  const service = new PaymentOrchestrationService(
    new PaymentProviderRegistry([{
      manifest: stripeModuleManifest,
      adapter,
      admission: async () => false,
    }]),
    persistence,
    health,
    ops,
  );
  await assert.rejects(
    service.authorize(authorizationInput()),
    PaymentProviderAdmissionError,
  );
  assert.equal(economicCalls, 0);
  assert.equal(persistence.payments.size, 0);
  assert.equal(persistence.attempts.size, 0);
  assert.equal(persistence.events.size, 0);
  assert.equal(ops.events.length, 0);
});
