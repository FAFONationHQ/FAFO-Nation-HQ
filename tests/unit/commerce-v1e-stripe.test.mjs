import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { test } from "vitest";

import {
  checkoutSessionId,
  createMoney,
  idempotencyKey,
  paymentAttemptId,
  paymentId,
} from "../../lib/foundation/commerce/core.ts";
import { createCheckoutFunnelEvent } from "../../lib/foundation/commerce/observability.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";
import { transitionModuleHealth } from "../../lib/foundation/modules.ts";
import {
  createStripeOperationalEvent,
  loadStripeTestConfiguration,
  normalizeStripeWebhook,
  stripeModuleManifest,
  StripeConfigurationError,
  StripePaymentAdapter,
  StripeSdkGateway,
  StripeWebhookError,
  verifyStripeWebhook,
} from "../../lib/integrations/stripe/index.ts";

const intent = (status, id = `pi_${randomUUID()}`, failureCode) => ({ id, status, failureCode });

class FakeStripeGateway {
  authorization = new Map();
  intents = new Map();
  createCalls = 0;
  economicAuthorizations = 0;
  captureCalls = 0;
  economicCaptures = 0;
  nextAuthorization = intent("requires_capture");
  throwAfterAuthorization = false;
  throwAfterCapture = false;

  async createAndConfirm(command) {
    this.createCalls += 1;
    if (this.authorization.has(command.idempotencyKey)) {
      return this.authorization.get(command.idempotencyKey);
    }
    this.economicAuthorizations += 1;
    const result = this.nextAuthorization;
    this.authorization.set(command.idempotencyKey, result);
    this.intents.set(result.id, result);
    if (this.throwAfterAuthorization) {
      this.throwAfterAuthorization = false;
      throw { type: "StripeConnectionError", code: "CONNECTION_LOST" };
    }
    return result;
  }

  async capture(providerReference, key) {
    this.captureCalls += 1;
    const cacheKey = `capture:${key}`;
    if (this.authorization.has(cacheKey)) return this.authorization.get(cacheKey);
    this.economicCaptures += 1;
    const result = intent("succeeded", providerReference);
    this.authorization.set(cacheKey, result);
    this.intents.set(providerReference, result);
    if (this.throwAfterCapture) {
      this.throwAfterCapture = false;
      throw { type: "StripeAPIError", statusCode: 500, code: "INDETERMINATE" };
    }
    return result;
  }

  async retrieve(providerReference) {
    const result = this.intents.get(providerReference);
    if (!result) throw { type: "StripeInvalidRequestError", code: "NOT_FOUND" };
    return result;
  }
}

const request = (key = `authorize-${randomUUID()}`) => ({
  tenantId: "tenant-a",
  paymentId: paymentId("payment-a"),
  paymentAttemptId: paymentAttemptId("attempt-a"),
  checkoutId: checkoutSessionId("checkout-a"),
  amount: createMoney(2500, "CAD"),
  paymentMethodReference: "pm_test_reference",
  idempotencyKey: idempotencyKey(key),
});

test("Stripe adapter authorizes then captures through provider-neutral NRDC states", async () => {
  const gateway = new FakeStripeGateway();
  const adapter = new StripePaymentAdapter(gateway);
  const authorized = await adapter.authorize(request());
  assert.equal(authorized.state, "AUTHORIZED");
  const captured = await adapter.capture({
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-a"),
    providerReference: authorized.providerReference,
    idempotencyKey: idempotencyKey("capture-a"),
  });
  assert.equal(captured.state, "CAPTURED");
  assert.equal(gateway.economicAuthorizations, 1);
  assert.equal(gateway.economicCaptures, 1);
});

test("decline and authentication-required evidence remain provider-neutral", async () => {
  const gateway = new FakeStripeGateway();
  gateway.nextAuthorization = intent("requires_payment_method", undefined, "card_declined");
  assert.deepEqual(
    await new StripePaymentAdapter(gateway).authorize(request("decline")),
    {
      state: "DECLINED",
      providerReference: gateway.nextAuthorization.id,
      reconciliation: "FINAL",
      failureCode: "card_declined",
    },
  );
  gateway.nextAuthorization = intent("requires_action");
  assert.equal(
    (await new StripePaymentAdapter(gateway).authorize(request("auth-action"))).state,
    "REQUIRES_ACTION",
  );
});

test("Stripe card errors preserve embedded PaymentIntent decline evidence", async () => {
  const gateway = new StripeSdkGateway(`sk_test_${randomUUID().replaceAll("-", "")}`);
  gateway.client.paymentIntents.create = async () => {
    throw {
      type: "StripeCardError",
      payment_intent: {
        id: "pi_gateway_decline",
        object: "payment_intent",
        status: "requires_payment_method",
        last_payment_error: { decline_code: "card_declined" },
      },
    };
  };
  assert.deepEqual(
    await new StripePaymentAdapter(gateway).authorize(request("gateway-decline")),
    {
      state: "DECLINED",
      providerReference: "pi_gateway_decline",
      reconciliation: "FINAL",
      failureCode: "card_declined",
    },
  );
});

test("identical authorization submission reuses one Stripe economic operation", async () => {
  const gateway = new FakeStripeGateway();
  const adapter = new StripePaymentAdapter(gateway);
  const same = request("same-idempotency");
  const [first, second] = await Promise.all([adapter.authorize(same), adapter.authorize(same)]);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(gateway.economicAuthorizations, 1);
});

test("unknown authorization reconciles after restart with the identical idempotency identity", async () => {
  const gateway = new FakeStripeGateway();
  gateway.throwAfterAuthorization = true;
  const input = request("unknown-authorization");
  const uncertain = await new StripePaymentAdapter(gateway).authorize(input);
  assert.equal(uncertain.state, "UNKNOWN");
  assert.equal(uncertain.reconciliation, "REQUIRED");
  const restarted = new StripePaymentAdapter(gateway);
  const reconciled = await restarted.reconcileAuthorization(input);
  assert.equal(reconciled.state, "AUTHORIZED");
  assert.equal(gateway.economicAuthorizations, 1);
});

test("unknown capture reconciles by retrieval and never submits a second capture", async () => {
  const gateway = new FakeStripeGateway();
  gateway.intents.set("pi_capture", intent("requires_capture", "pi_capture"));
  gateway.throwAfterCapture = true;
  const input = {
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-a"),
    providerReference: "pi_capture",
    idempotencyKey: idempotencyKey("capture-unknown"),
  };
  assert.equal((await new StripePaymentAdapter(gateway).capture(input)).state, "UNKNOWN");
  assert.equal((await new StripePaymentAdapter(gateway).reconcileCapture(input)).state, "CAPTURED");
  assert.equal(gateway.economicCaptures, 1);
  assert.equal(gateway.captureCalls, 1);
});

test("contained Stripe module refuses economic work while unrelated contracts remain usable", async () => {
  const gateway = new FakeStripeGateway();
  const adapter = new StripePaymentAdapter(gateway, () => ({
    moduleId: "stripe-payments",
    tenantId: "tenant-a",
    state: "CONTAINED",
    reasonCode: "OPERATOR_DISABLED",
    initiatedBy: "OPERATOR",
    changedAt: new Date().toISOString(),
  }));
  const result = await adapter.authorize(request("contained"));
  assert.equal(result.failureCode, "MODULE_UNAVAILABLE");
  assert.equal(gateway.createCalls, 0);
  assert.equal(createMoney(100, "CAD").minorUnits, 100);
});

test("Stripe restoration requires explicit recovery validation", async () => {
  const contained = {
    moduleId: "stripe-payments",
    tenantId: "tenant-a",
    state: "CONTAINED",
    reasonCode: "SYSTEMIC_FAILURE",
    initiatedBy: "SYSTEM",
    changedAt: new Date(0).toISOString(),
  };
  assert.throws(() => transitionModuleHealth(contained, {
    ...contained,
    state: "ACTIVE",
    initiatedBy: "OPERATOR",
    changedAt: new Date(1).toISOString(),
  }));
  const restored = transitionModuleHealth(contained, {
    ...contained,
    state: "ACTIVE",
    initiatedBy: "OPERATOR",
    changedAt: new Date(2).toISOString(),
    recoveryValidation: {
      outcome: "PASSED",
      validatedAt: new Date(2).toISOString(),
      validatorRef: "stripe-contract-suite",
    },
  });
  const gateway = new FakeStripeGateway();
  assert.equal(
    (await new StripePaymentAdapter(gateway, () => restored).authorize(request("restored"))).state,
    "AUTHORIZED",
  );
});

test("deterministic provider errors remain technical failures, not abandonment or unknown", async () => {
  const gateway = new FakeStripeGateway();
  gateway.createAndConfirm = async () => {
    throw { type: "StripeInvalidRequestError", code: "INVALID_REQUEST" };
  };
  const result = await new StripePaymentAdapter(gateway).authorize(request("technical"));
  assert.equal(result.state, "TECHNICAL_FAILURE");
  assert.equal(result.reconciliation, "FINAL");
});

test("Stripe runtime configuration fails closed for missing, ambiguous, and live credentials", () => {
  assert.throws(() => loadStripeTestConfiguration({}), StripeConfigurationError);
  const testKey = `sk_test_${randomUUID().replaceAll("-", "")}`;
  const signingSecret = `whsec_${randomUUID().replaceAll("-", "")}`;
  assert.equal(loadStripeTestConfiguration({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: testKey,
    STRIPE_WEBHOOK_SECRET: signingSecret,
  }).mode, "TEST");
  const liveKey = ["sk", "live", randomUUID().replaceAll("-", "")].join("_");
  assert.throws(() => loadStripeTestConfiguration({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: liveKey,
    STRIPE_WEBHOOK_SECRET: signingSecret,
  }), (error) => error.code === "LIVE_CREDENTIAL");
});

const webhookPayload = (overrides = {}) => JSON.stringify({
  id: `evt_${randomUUID()}`,
  object: "event",
  api_version: null,
  created: 1_787_440_000,
  data: {
    object: {
      id: "pi_webhook",
      object: "payment_intent",
      metadata: {
        nrdc_tenant_id: "tenant-a",
        nrdc_payment_id: "payment-a",
        nrdc_attempt_id: "attempt-a",
        nrdc_checkout_id: "checkout-a",
      },
      status: "requires_capture",
      last_payment_error: null,
    },
  },
  livemode: false,
  pending_webhooks: 1,
  request: null,
  type: "payment_intent.amount_capturable_updated",
  ...overrides,
});

test("verified raw Stripe webhook normalizes only after signature validation", () => {
  const secretKey = `sk_test_${randomUUID().replaceAll("-", "")}`;
  const client = new Stripe(secretKey);
  const secret = `whsec_${randomUUID().replaceAll("-", "")}`;
  const payload = webhookPayload();
  const signature = client.webhooks.generateTestHeaderString({ payload, secret });
  const verified = verifyStripeWebhook({ client }, payload, signature, secret);
  const normalized = normalizeStripeWebhook(verified);
  assert.equal(normalized.targetAttemptState, "AUTHORIZED");
  assert.equal(normalized.tenantId, "tenant-a");
});

test("invalid webhook signature and malformed signed payload are rejected", () => {
  const client = new Stripe(`sk_test_${randomUUID().replaceAll("-", "")}`);
  const secret = `whsec_${randomUUID().replaceAll("-", "")}`;
  const payload = webhookPayload();
  assert.throws(
    () => verifyStripeWebhook({ client }, payload, "t=1,v1=invalid", secret),
    (error) => error instanceof StripeWebhookError && error.code === "INVALID_SIGNATURE",
  );
  const malformed = "{not-json";
  const signature = client.webhooks.generateTestHeaderString({ payload: malformed, secret });
  assert.throws(
    () => verifyStripeWebhook({ client }, malformed, signature, secret),
    (error) => error instanceof StripeWebhookError && error.code === "MALFORMED_EVENT",
  );
});

test("Stripe manifest, shared Ops events, and checkout outcomes stay contained and privacy safe", () => {
  assert.equal(stripeModuleManifest.id, "stripe-payments");
  assert.deepEqual(stripeModuleManifest.dependencies.required, ["payments"]);
  const decline = createStripeOperationalEvent({
    eventId: "stripe-decline",
    condition: "DECLINE",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    attemptId: "attempt-a",
    correlationId: "payment-a",
    failureCode: "card_declined",
  });
  assert.equal(decline.severity, "GENERAL");
  const unknown = createStripeOperationalEvent({
    eventId: "stripe-unknown",
    condition: "UNKNOWN_OUTCOME",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    attemptId: "attempt-a",
    correlationId: "payment-a",
  });
  assert.equal(unknown.severity, "RED_FLAG");
  const switched = createCheckoutFunnelEvent({
    eventId: "switch",
    action: "METHOD_SWITCHED",
    outcome: "SWITCHED",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    checkoutId: "checkout-a",
    correlationId: "payment-a",
    provider: "stripe",
  });
  assert.equal(switched.metadata.outcome, "SWITCHED");
  assert.notEqual(switched.metadata.outcome, "ABANDONED");
  const interrupted = createCheckoutFunnelEvent({
    eventId: "authentication-interrupted",
    action: "AUTHENTICATION_INTERRUPTED",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    checkoutId: "checkout-a",
    correlationId: "payment-a",
    provider: "stripe",
  });
  assert.equal(interrupted.metadata.outcome, undefined);
});
