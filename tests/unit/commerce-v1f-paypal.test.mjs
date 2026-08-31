import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, test } from "vitest";

import { createCommerceRuntime } from "../../lib/commerce-runtime.ts";
import { prisma } from "../../lib/prisma.ts";
import {
  checkoutSessionId,
  createLogicalPayment,
  createMoney,
  createPaymentAttempt,
  idempotencyKey,
  paymentAttemptId,
  paymentAttemptTransitionIsAllowed,
  paymentId,
} from "../../lib/foundation/commerce/core.ts";
import { createCheckoutFunnelEvent } from "../../lib/foundation/commerce/observability.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";
import { transitionModuleHealth } from "../../lib/foundation/modules.ts";
import { StripePaymentAdapter } from "../../lib/integrations/stripe/index.ts";
import {
  createPayPalOperationalEvent,
  decodePayPalCorrelation,
  encodePayPalCorrelation,
  loadPayPalConfiguration,
  loadPayPalCredentials,
  loadPayPalSandboxCredentials,
  loadPayPalSandboxConfiguration,
  normalizePayPalWebhook,
  paypalAmount,
  paypalCanonicalEvent,
  paypalModuleManifest,
  PayPalConfigurationError,
  PayPalGatewayError,
  PayPalPaymentAdapter,
  PayPalSdkGateway,
  PayPalWebhookError,
  verifyPayPalWebhook,
} from "../../lib/integrations/paypal/index.ts";

const externalAcceptanceEnabled = process.env.PAYPAL_EXTERNAL_ACCEPTANCE === "1";
const externalAcceptanceTest = externalAcceptanceEnabled ? test : test.skip;
const externalPrefix = `v1f-${process.pid}-${Date.now().toString(36)}`;
const externalTenantId = `${externalPrefix}-t`;

if (externalAcceptanceEnabled) {
  afterAll(async () => {
    await prisma.platformOpsEvent.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.platformModuleHealth.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.commerceProviderEvent.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.commercePaymentAttempt.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.commerceEvent.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.commercePayment.deleteMany({ where: { tenantId: externalTenantId } });
    await prisma.$disconnect();
  });
}

const projectEnvironment = () => {
  const values = new Map();
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || line.trimStart().startsWith("#")) continue;
    const value = match[2].trim();
    values.set(
      match[1],
      value.length >= 2 && ((value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith("'") && value.endsWith("'")))
        ? value.slice(1, -1)
        : value,
    );
  }
  return Object.freeze({
    STRIPE_MODE: values.get("STRIPE_MODE") ?? process.env.STRIPE_MODE,
    STRIPE_SECRET_KEY: values.get("STRIPE_SECRET_KEY") ?? process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: values.get("STRIPE_WEBHOOK_SECRET") ?? process.env.STRIPE_WEBHOOK_SECRET,
    PAYPAL_CLIENT_ID: values.get("PAYPAL_CLIENT_ID"),
    PAYPAL_CLIENT_SECRET: values.get("PAYPAL_CLIENT_SECRET"),
  });
};

const authorization = (status = "CREATED", id = `AUTH-${randomUUID()}`, failureCode) => ({
  id,
  kind: "AUTHORIZATION",
  status,
  failureCode,
});

const capture = (status = "COMPLETED", id = `CAP-${randomUUID()}`, failureCode) => ({
  id,
  kind: "CAPTURE",
  status,
  failureCode,
});

class FakePayPalGateway {
  authorizations = new Map();
  captures = new Map();
  authorizationById = new Map();
  authorizeCalls = 0;
  economicAuthorizations = 0;
  captureCalls = 0;
  economicCaptures = 0;
  nextAuthorization = authorization();
  throwAfterAuthorization = false;
  throwAfterCapture = false;
  signatureValid = true;
  webhookVerification;

  async authorize(command) {
    this.authorizeCalls += 1;
    if (this.authorizations.has(command.idempotencyKey)) {
      return this.authorizations.get(command.idempotencyKey);
    }
    this.economicAuthorizations += 1;
    const result = this.nextAuthorization;
    this.authorizations.set(command.idempotencyKey, result);
    this.authorizationById.set(result.id, result);
    if (this.throwAfterAuthorization) {
      this.throwAfterAuthorization = false;
      throw new PayPalGatewayError("NETWORK_ERROR", 0, true);
    }
    return result;
  }

  async capture(authorizationId, key) {
    this.captureCalls += 1;
    if (this.captures.has(key)) return this.captures.get(key);
    this.economicCaptures += 1;
    const result = capture("COMPLETED", `CAPTURE-FOR-${authorizationId}`);
    this.captures.set(key, result);
    this.authorizationById.set(authorizationId, authorization("CAPTURED", authorizationId));
    if (this.throwAfterCapture) {
      this.throwAfterCapture = false;
      throw new PayPalGatewayError("NETWORK_ERROR", 0, true);
    }
    return result;
  }

  async retrieveAuthorization(authorizationId) {
    const result = this.authorizationById.get(authorizationId);
    if (!result) throw new PayPalGatewayError("RESOURCE_NOT_FOUND", 404, false);
    return result;
  }

  async verifyWebhookSignature(input) {
    this.webhookVerification = input;
    return this.signatureValid;
  }
}

class FakeStripeGateway {
  economicAuthorizations = 0;
  economicCaptures = 0;
  async createAndConfirm() {
    this.economicAuthorizations += 1;
    return { id: "pi_declined", status: "requires_payment_method", failureCode: "card_declined" };
  }
  async capture(providerReference) {
    this.economicCaptures += 1;
    return { id: providerReference, status: "succeeded" };
  }
  async retrieve(providerReference) {
    return { id: providerReference, status: "requires_payment_method", failureCode: "card_declined" };
  }
}

const request = (key = `authorize-${randomUUID()}`, overrides = {}) => ({
  tenantId: "tenant-a",
  paymentId: paymentId("payment-a"),
  paymentAttemptId: paymentAttemptId("attempt-paypal"),
  checkoutId: checkoutSessionId("checkout-a"),
  amount: createMoney(2500, "CAD"),
  paymentMethodReference: "PAYPAL-ORDER-A",
  idempotencyKey: idempotencyKey(key),
  ...overrides,
});

test("PayPal adapter authorizes then captures through canonical NRDC states", async () => {
  const gateway = new FakePayPalGateway();
  const adapter = new PayPalPaymentAdapter(gateway);
  const authorized = await adapter.authorize(request());
  assert.equal(authorized.state, "AUTHORIZED");
  const captured = await adapter.capture({
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-paypal"),
    providerReference: authorized.providerReference,
    idempotencyKey: idempotencyKey("capture-a"),
  });
  assert.equal(captured.state, "CAPTURED");
  assert.equal(captured.providerReference, authorized.providerReference);
  assert.equal(gateway.economicAuthorizations, 1);
  assert.equal(gateway.economicCaptures, 1);
});

test("payer action, declines, and deterministic failures remain provider-neutral", async () => {
  const gateway = new FakePayPalGateway();
  gateway.nextAuthorization = { id: "ORDER-A", kind: "ORDER", status: "PAYER_ACTION_REQUIRED" };
  const action = await new PayPalPaymentAdapter(gateway).authorize(request("action"));
  assert.equal(action.state, "REQUIRES_ACTION");
  assert.equal(action.providerReference, undefined);

  gateway.nextAuthorization = authorization("DENIED", "AUTH-DENIED", "PAYMENT_DENIED");
  const denied = await new PayPalPaymentAdapter(gateway).authorize(request("denied"));
  assert.equal(denied.state, "DECLINED");
  assert.equal(denied.reconciliation, "FINAL");

  gateway.authorize = async () => {
    throw new PayPalGatewayError("ORDER_AMOUNT_MISMATCH", 0, false);
  };
  const invalid = await new PayPalPaymentAdapter(gateway).authorize(request("invalid"));
  assert.equal(invalid.state, "TECHNICAL_FAILURE");
  assert.equal(invalid.reconciliation, "FINAL");
});

test("identical authorization and capture submissions reuse one PayPal economic operation", async () => {
  const gateway = new FakePayPalGateway();
  const adapter = new PayPalPaymentAdapter(gateway);
  const same = request("same-authorization");
  const [first, second] = await Promise.all([adapter.authorize(same), adapter.authorize(same)]);
  assert.equal(first.providerReference, second.providerReference);
  assert.equal(gateway.economicAuthorizations, 1);
  const captureInput = {
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-paypal"),
    providerReference: first.providerReference,
    idempotencyKey: idempotencyKey("same-capture"),
  };
  await Promise.all([adapter.capture(captureInput), adapter.capture(captureInput)]);
  assert.equal(gateway.economicCaptures, 1);
});

test("unknown authorization reconciles without creating a second authorization", async () => {
  const gateway = new FakePayPalGateway();
  gateway.throwAfterAuthorization = true;
  const input = request("unknown-authorization");
  const uncertain = await new PayPalPaymentAdapter(gateway).authorize(input);
  assert.equal(uncertain.state, "UNKNOWN");
  assert.equal(uncertain.reconciliation, "REQUIRED");
  const reconciled = await new PayPalPaymentAdapter(gateway).reconcileAuthorization(input);
  assert.equal(reconciled.state, "AUTHORIZED");
  assert.equal(gateway.economicAuthorizations, 1);
});

test("unknown capture reconciles by authorization retrieval without a second capture", async () => {
  const gateway = new FakePayPalGateway();
  gateway.authorizationById.set("AUTH-A", authorization("CREATED", "AUTH-A"));
  gateway.throwAfterCapture = true;
  const input = {
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-paypal"),
    providerReference: "AUTH-A",
    idempotencyKey: idempotencyKey("unknown-capture"),
  };
  assert.equal((await new PayPalPaymentAdapter(gateway).capture(input)).state, "UNKNOWN");
  assert.equal((await new PayPalPaymentAdapter(gateway).reconcileCapture(input)).state, "CAPTURED");
  assert.equal(gateway.economicCaptures, 1);
  assert.equal(gateway.captureCalls, 1);
});

test("capture reconciliation remains pending while PayPal still reports an open authorization", async () => {
  const gateway = new FakePayPalGateway();
  gateway.authorizationById.set("AUTH-PENDING", authorization("CREATED", "AUTH-PENDING"));
  const result = await new PayPalPaymentAdapter(gateway).reconcileCapture({
    tenantId: "tenant-a",
    paymentId: paymentId("payment-a"),
    paymentAttemptId: paymentAttemptId("attempt-paypal"),
    providerReference: "AUTH-PENDING",
    idempotencyKey: idempotencyKey("capture-pending"),
  });
  assert.equal(result.state, "CAPTURE_REQUESTED");
  assert.equal(result.reconciliation, "REQUIRED");
  assert.equal(gateway.economicCaptures, 0);
});

test("contained PayPal module refuses economic work and restoration requires validation", async () => {
  const gateway = new FakePayPalGateway();
  const contained = {
    moduleId: "paypal-payments",
    tenantId: "tenant-a",
    state: "CONTAINED",
    reasonCode: "SYSTEMIC_FAILURE",
    initiatedBy: "SYSTEM",
    changedAt: new Date(0).toISOString(),
  };
  const unavailable = await new PayPalPaymentAdapter(gateway, () => contained).authorize(request("contained"));
  assert.equal(unavailable.failureCode, "MODULE_UNAVAILABLE");
  assert.equal(gateway.authorizeCalls, 0);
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
      validatorRef: "paypal-contract-suite",
    },
  });
  assert.equal(
    (await new PayPalPaymentAdapter(gateway, () => restored).authorize(request("restored"))).state,
    "AUTHORIZED",
  );
});

test("PayPal configuration isolates Sandbox and LIVE identities while preserving safe Sandbox defaults", () => {
  assert.throws(() => loadPayPalSandboxConfiguration({}), PayPalConfigurationError);
  const sandbox = {
    PAYPAL_SANDBOX_CLIENT_ID: "sandbox-client-id",
    PAYPAL_SANDBOX_CLIENT_SECRET: "sandbox-client-secret",
    PAYPAL_SANDBOX_WEBHOOK_ID: "SANDBOXWEBHOOK123",
  };
  const live = {
    PAYPAL_LIVE_CLIENT_ID: "live-client-id",
    PAYPAL_LIVE_CLIENT_SECRET: "live-client-secret",
    PAYPAL_LIVE_WEBHOOK_ID: "LIVEWEBHOOK123",
  };
  const defaulted = loadPayPalConfiguration(sandbox);
  assert.equal(defaulted.mode, "SANDBOX");
  assert.equal(defaulted.apiBaseUrl, "https://api-m.sandbox.paypal.com");
  assert.equal(defaulted.webhookId, sandbox.PAYPAL_SANDBOX_WEBHOOK_ID);
  const legacySandbox = {
    PAYPAL_CLIENT_ID: sandbox.PAYPAL_SANDBOX_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: sandbox.PAYPAL_SANDBOX_CLIENT_SECRET,
    PAYPAL_WEBHOOK_ID: sandbox.PAYPAL_SANDBOX_WEBHOOK_ID,
  };
  assert.equal(loadPayPalSandboxCredentials(legacySandbox).mode, "SANDBOX");
  assert.equal(loadPayPalSandboxConfiguration(legacySandbox).webhookId, legacySandbox.PAYPAL_WEBHOOK_ID);
  const liveConfiguration = loadPayPalConfiguration({ PAYPAL_MODE: "LIVE", ...sandbox, ...live });
  assert.equal(liveConfiguration.mode, "LIVE");
  assert.equal(liveConfiguration.apiBaseUrl, "https://api-m.paypal.com");
  assert.equal(liveConfiguration.clientId, live.PAYPAL_LIVE_CLIENT_ID);
  assert.equal(liveConfiguration.clientSecret, live.PAYPAL_LIVE_CLIENT_SECRET);
  assert.equal(liveConfiguration.webhookId, live.PAYPAL_LIVE_WEBHOOK_ID);
  assert.throws(
    () => loadPayPalSandboxConfiguration({ PAYPAL_MODE: "LIVE", ...live }),
    (error) => error.code === "LIVE_CREDENTIAL",
  );
  assert.throws(
    () => loadPayPalConfiguration({ ...sandbox, PAYPAL_MODE: "anything" }),
    (error) => error.code === "AMBIGUOUS",
  );
  assert.throws(
    () => loadPayPalConfiguration({ PAYPAL_MODE: "LIVE", ...sandbox }),
    (error) => error.code === "MISSING",
  );
  assert.throws(
    () => loadPayPalConfiguration({ PAYPAL_MODE: "LIVE", ...legacySandbox }),
    (error) => error.code === "MISSING",
  );
  assert.throws(
    () => loadPayPalConfiguration({ PAYPAL_MODE: "LIVE", ...live, PAYPAL_LIVE_WEBHOOK_ID: undefined }),
    (error) => error.code === "MISSING",
  );
  assert.throws(
    () => loadPayPalConfiguration({ ...sandbox, PAYPAL_SANDBOX_WEBHOOK_ID: undefined, ...live }),
    (error) => error.code === "MISSING",
  );
});

test("application Commerce composition registers PayPal beside Stripe without duplicating payments", () => {
  const runtime = createCommerceRuntime({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: `sk_test_${randomUUID().replaceAll("-", "")}`,
    STRIPE_WEBHOOK_SECRET: `whsec_${randomUUID().replaceAll("-", "")}`,
    PAYPAL_SANDBOX_CLIENT_ID: "sandbox-client-id",
    PAYPAL_SANDBOX_CLIENT_SECRET: "sandbox-client-secret",
  });
  assert.equal(runtime.providers.require("paypal").manifest.id, paypalModuleManifest.id);
  assert.equal(runtime.providers.require("stripe").manifest.id, "stripe-payments");
  assert.equal(runtime.providers.composition.enabled.has("payments"), true);
  assert.equal(runtime.providers.composition.enabled.has(paypalModuleManifest.id), true);
  assert.equal(runtime.payments.registry, runtime.providers);
  assert.equal(runtime.paypal.gateway instanceof PayPalSdkGateway, true);
});

test("PayPal amount and opaque correlation contracts are deterministic and bounded", () => {
  assert.equal(paypalAmount(2500, "CAD"), "25.00");
  assert.equal(paypalAmount(2500, "JPY"), "2500");
  const correlation = {
    tenantId: "tenant-a",
    paymentId: "payment-a",
    paymentAttemptId: "attempt-a",
    checkoutId: "checkout-a",
    orderId: "order-a",
  };
  assert.deepEqual(decodePayPalCorrelation(encodePayPalCorrelation(correlation)), correlation);
  assert.throws(
    () => encodePayPalCorrelation({ ...correlation, tenantId: "x".repeat(260) }),
    (error) => error.code === "CORRELATION_TOO_LARGE",
  );
});

const jsonResponse = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status,
  headers: { "Content-Type": "application/json" },
});

const oauth = () => jsonResponse({ access_token: "test-access-token", expires_in: 3600 });

const sandboxGatewayCredentials = loadPayPalCredentials({
  PAYPAL_MODE: "SANDBOX",
  PAYPAL_SANDBOX_CLIENT_ID: "sandbox-client",
  PAYPAL_SANDBOX_CLIENT_SECRET: "sandbox-secret",
});

const liveGatewayCredentials = loadPayPalCredentials({
  PAYPAL_MODE: "LIVE",
  PAYPAL_LIVE_CLIENT_ID: "live-client",
  PAYPAL_LIVE_CLIENT_SECRET: "live-secret",
});

const correlation = {
  tenantId: "tenant-a",
  paymentId: "payment-a",
  paymentAttemptId: "attempt-a",
  checkoutId: "checkout-a",
};

const approvedOrder = (overrides = {}) => ({
  id: "PAYPAL-ORDER-A",
  intent: "AUTHORIZE",
  status: "APPROVED",
  purchase_units: [{
    custom_id: encodePayPalCorrelation(correlation),
    amount: { currency_code: "CAD", value: "25.00" },
  }],
  ...overrides,
});

test("PayPal SDK gateway creates only sandbox AUTHORIZE orders with stable request identity", async () => {
  const calls = [];
  const responses = [
    oauth(),
    jsonResponse({
      id: "PAYPAL-ORDER-A",
      status: "CREATED",
      links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=A" }],
    }, 201),
    jsonResponse({
      id: "PAYPAL-ORDER-A",
      status: "CREATED",
      links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=A" }],
    }, 201),
  ];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });
  const command = {
    amountMinor: 2500,
    currency: "CAD",
    idempotencyKey: "create-order-a",
    correlation,
    returnUrl: "https://preview.example.test/paypal/return",
    cancelUrl: "https://preview.example.test/paypal/cancel",
  };
  const first = await gateway.createOrder(command);
  const second = await gateway.createOrder(command);
  assert.equal(first.orderId, second.orderId);
  assert.equal(first.payerActionUrl.includes("sandbox.paypal.com"), true);
  assert.equal(calls[1].url.startsWith("https://api-m.sandbox.paypal.com/"), true);
  assert.equal(calls[1].init.headers["PayPal-Request-Id"], calls[2].init.headers["PayPal-Request-Id"]);
  assert.equal(calls[1].init.headers["PayPal-Request-Id"].length <= 38, true);
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.intent, "AUTHORIZE");
  assert.deepEqual(decodePayPalCorrelation(body.purchase_units[0].custom_id), correlation);
});

test("PayPal SDK gateway selects the LIVE endpoint for OAuth and Orders v2", async () => {
  const calls = [];
  const responses = [oauth(), jsonResponse({
    id: "PAYPAL-LIVE-ORDER-A",
    status: "CREATED",
    links: [{ rel: "payer-action", href: "https://www.paypal.com/checkoutnow?token=A" }],
  }, 201)];
  const gateway = new PayPalSdkGateway(liveGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });

  const result = await gateway.createOrder({
    amountMinor: 100,
    currency: "CAD",
    idempotencyKey: "live-create-order-a",
    correlation,
    returnUrl: "https://shop.example.test/paypal/return",
    cancelUrl: "https://shop.example.test/paypal/cancel",
  });

  assert.equal(result.orderId, "PAYPAL-LIVE-ORDER-A");
  assert.deepEqual(calls.map(({ url }) => url), [
    "https://api-m.paypal.com/v1/oauth2/token",
    "https://api-m.paypal.com/v2/checkout/orders",
  ]);
});

test("PayPal SDK gateway validates amount and tenant correlation before authorization", async () => {
  const calls = [];
  const responses = [oauth(), jsonResponse(approvedOrder({
    purchase_units: [{
      custom_id: encodePayPalCorrelation({ ...correlation, tenantId: "tenant-b" }),
      amount: { currency_code: "CAD", value: "25.00" },
    }],
  }))];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });
  await assert.rejects(
    gateway.authorize({
      paypalOrderId: "PAYPAL-ORDER-A",
      amountMinor: 2500,
      currency: "CAD",
      idempotencyKey: "authorize-a",
      correlation,
    }),
    (error) => error.code === "ORDER_CORRELATION_MISMATCH" && !error.outcomeUncertain,
  );
  assert.equal(calls.filter(({ url }) => url.endsWith("/authorize")).length, 0);
});

test("PayPal SDK gateway authorizes approved order using one sandbox idempotency key", async () => {
  const calls = [];
  const responses = [
    oauth(),
    jsonResponse(approvedOrder()),
    jsonResponse({
      ...approvedOrder({ status: "COMPLETED" }),
      purchase_units: [{
        custom_id: encodePayPalCorrelation(correlation),
        amount: { currency_code: "CAD", value: "25.00" },
        payments: { authorizations: [{ id: "AUTH-A", status: "CREATED" }] },
      }],
    }, 201),
  ];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });
  const result = await gateway.authorize({
    paypalOrderId: "PAYPAL-ORDER-A",
    amountMinor: 2500,
    currency: "CAD",
    idempotencyKey: "authorize-a",
    correlation,
  });
  assert.equal(result.id, "AUTH-A");
  assert.equal(result.kind, "AUTHORIZATION");
  assert.equal(calls.at(-1).url, "https://api-m.sandbox.paypal.com/v2/checkout/orders/PAYPAL-ORDER-A/authorize");
  assert.equal(calls.at(-1).init.headers["PayPal-Request-Id"].length <= 38, true);
});

test("PayPal SDK gateway resolves a losing authorization conflict by provider readback", async () => {
  const calls = [];
  const authorizedOrder = {
    ...approvedOrder({ status: "COMPLETED" }),
    purchase_units: [{
      custom_id: encodePayPalCorrelation(correlation),
      amount: { currency_code: "CAD", value: "25.00" },
      payments: { authorizations: [{ id: "AUTH-A", status: "CREATED" }] },
    }],
  };
  const responses = [
    oauth(),
    jsonResponse(approvedOrder()),
    jsonResponse({
      name: "UNPROCESSABLE_ENTITY",
      details: [{ issue: "ORDER_ALREADY_AUTHORIZED" }],
    }, 422),
    jsonResponse(authorizedOrder),
  ];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });
  const result = await gateway.authorize({
    paypalOrderId: "PAYPAL-ORDER-A",
    amountMinor: 2500,
    currency: "CAD",
    idempotencyKey: "authorize-loser",
    correlation,
  });
  assert.equal(result.id, "AUTH-A");
  assert.equal(result.kind, "AUTHORIZATION");
  assert.equal(calls.filter(({ url }) => url.endsWith("/authorize")).length, 1);
  assert.equal(calls.filter(({ url }) => url.endsWith("/PAYPAL-ORDER-A")).length, 2);
});

test("PayPal SDK gateway resolves a losing capture conflict by provider readback", async () => {
  const calls = [];
  const responses = [
    oauth(),
    jsonResponse({
      name: "UNPROCESSABLE_ENTITY",
      details: [{ issue: "AUTHORIZATION_ALREADY_CAPTURED" }],
    }, 422),
    jsonResponse({ id: "AUTH-A", status: "CAPTURED" }),
  ];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  });

  const result = await gateway.capture("AUTH-A", "capture-loser");

  assert.equal(result.id, "AUTH-A");
  assert.equal(result.kind, "AUTHORIZATION");
  assert.equal(result.status, "CAPTURED");
  assert.equal(calls.filter(({ url }) => url.endsWith("/AUTH-A/capture")).length, 1);
  assert.equal(calls.filter(({ url }) => url.endsWith("/AUTH-A")).length, 1);
});

test("PayPal concurrent idempotency conflicts remain UNKNOWN until reconciliation", async () => {
  const responses = [
    oauth(),
    jsonResponse(approvedOrder()),
    jsonResponse({
      name: "RESOURCE_CONFLICT",
      details: [{ issue: "PREVIOUS_REQUEST_IN_PROGRESS" }],
    }, 409),
    jsonResponse(approvedOrder()),
  ];
  const gateway = new PayPalSdkGateway(sandboxGatewayCredentials, async () => responses.shift());
  const adapter = new PayPalPaymentAdapter(gateway);
  const result = await adapter.authorize(request("concurrent-provider-request", {
    paymentAttemptId: paymentAttemptId("attempt-a"),
  }));
  assert.equal(result.state, "UNKNOWN");
  assert.equal(result.reconciliation, "REQUIRED");
  assert.equal(result.failureCode, "PREVIOUS_REQUEST_IN_PROGRESS");
});

const webhookHeaders = {
  transmissionId: "transmission-a",
  transmissionTime: "2026-08-24T01:00:00Z",
  certUrl: "https://api-m.sandbox.paypal.com/v1/notifications/certs/CERT-A",
  authAlgorithm: "SHA256withRSA",
  transmissionSignature: "signature-a",
};

const sandboxWebhookConfiguration = { mode: "SANDBOX", webhookId: "SANDBOXWEBHOOK123" };
const liveWebhookConfiguration = { mode: "LIVE", webhookId: "LIVEWEBHOOK123" };

const webhookEvent = (overrides = {}) => ({
  id: "WH-EVENT-A",
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  create_time: "2026-08-24T01:00:00.000Z",
  resource: {
    id: "CAPTURE-A",
    status: "COMPLETED",
    custom_id: encodePayPalCorrelation({ ...correlation, orderId: "order-a" }),
    supplementary_data: { related_ids: { order_id: "PAYPAL-ORDER-A", authorization_id: "AUTH-A" } },
  },
  ...overrides,
});

test("PayPal webhook is normalized only after provider postback verification", async () => {
  const gateway = new FakePayPalGateway();
  const payload = JSON.stringify(webhookEvent());
  const verified = await verifyPayPalWebhook(gateway, payload, webhookHeaders, sandboxWebhookConfiguration);
  const normalized = normalizePayPalWebhook(verified);
  assert.equal(gateway.webhookVerification.webhookId, sandboxWebhookConfiguration.webhookId);
  assert.equal(normalized.providerObjectId, "AUTH-A");
  assert.equal(normalized.targetAttemptState, "CAPTURED");
  assert.equal(normalized.targetPaymentState, "CAPTURED");
  assert.equal(normalized.tenantId, "tenant-a");
  assert.equal(paypalCanonicalEvent(normalized).sourceModule, "paypal-payments");
});

test("PayPal webhook accepts LIVE certificate hosts with the isolated LIVE webhook identity", async () => {
  const gateway = new FakePayPalGateway();
  await verifyPayPalWebhook(
    gateway,
    JSON.stringify(webhookEvent()),
    { ...webhookHeaders, certUrl: "https://api-m.paypal.com/v1/notifications/certs/CERT-A" },
    liveWebhookConfiguration,
  );
  assert.equal(gateway.webhookVerification.webhookId, liveWebhookConfiguration.webhookId);
});

test("invalid PayPal signatures, malformed bodies, oversized bodies, and hostile cert URLs fail closed", async () => {
  const gateway = new FakePayPalGateway();
  gateway.signatureValid = false;
  await assert.rejects(
    verifyPayPalWebhook(gateway, JSON.stringify(webhookEvent()), webhookHeaders, sandboxWebhookConfiguration),
    (error) => error instanceof PayPalWebhookError && error.code === "INVALID_SIGNATURE",
  );
  await assert.rejects(
    verifyPayPalWebhook(gateway, "{not-json", webhookHeaders, sandboxWebhookConfiguration),
    (error) => error.code === "MALFORMED_EVENT",
  );
  await assert.rejects(
    verifyPayPalWebhook(
      gateway,
      "x".repeat(256 * 1024 + 1),
      webhookHeaders,
      sandboxWebhookConfiguration,
    ),
    (error) => error.code === "PAYLOAD_TOO_LARGE",
  );
  gateway.signatureValid = true;
  gateway.webhookVerification = undefined;
  await assert.rejects(
    verifyPayPalWebhook(
      gateway,
      JSON.stringify(webhookEvent()),
      { ...webhookHeaders, certUrl: "https://attacker.example/cert" },
      sandboxWebhookConfiguration,
    ),
    (error) => error.code === "INVALID_SIGNATURE",
  );
  assert.equal(gateway.webhookVerification, undefined);
});

test("PayPal webhook rejects missing correlation and preserves signed tenant scope", () => {
  assert.throws(
    () => normalizePayPalWebhook(webhookEvent({ resource: { id: "CAPTURE-A" } })),
    (error) => error.code === "MALFORMED_EVENT",
  );
  const otherTenant = normalizePayPalWebhook(webhookEvent({
    resource: {
      ...webhookEvent().resource,
      custom_id: encodePayPalCorrelation({ ...correlation, tenantId: "tenant-b" }),
    },
  }));
  assert.equal(otherTenant.tenantId, "tenant-b");
  assert.notEqual(otherTenant.tenantId, "tenant-a");
});

test("Stripe to PayPal method switching stays under one logical payment and one capture", async () => {
  const payment = createLogicalPayment({ id: "payment-a", checkoutId: "checkout-a" });
  const stripeAttempt = createPaymentAttempt({
    id: "attempt-stripe",
    payment,
    sequence: 1,
    provider: "stripe",
    method: "card",
    origin: "INITIAL",
    idempotencyKey: "stripe-authorize",
  });
  const paypalAttempt = createPaymentAttempt({
    id: "attempt-paypal",
    payment,
    sequence: 2,
    provider: "paypal",
    method: "paypal-wallet",
    origin: "METHOD_SWITCH",
    previousAttemptId: stripeAttempt.id,
    idempotencyKey: "paypal-authorize",
  });
  assert.equal(stripeAttempt.paymentId, paypalAttempt.paymentId);
  assert.equal(paypalAttempt.previousAttemptId, stripeAttempt.id);
  const stripeGateway = new FakeStripeGateway();
  const stripeResult = await new StripePaymentAdapter(stripeGateway).authorize(request("stripe-attempt", {
    paymentAttemptId: stripeAttempt.id,
  }));
  assert.equal(stripeResult.state, "DECLINED");
  assert.equal(paymentAttemptTransitionIsAllowed("DECLINED", "CAPTURE_REQUESTED"), false);

  const paypalGateway = new FakePayPalGateway();
  const paypalAdapter = new PayPalPaymentAdapter(paypalGateway);
  const paypalAuthorized = await paypalAdapter.authorize(request("paypal-attempt", {
    paymentAttemptId: paypalAttempt.id,
  }));
  await Promise.all([0, 1, 2].map(() => paypalAdapter.capture({
    tenantId: "tenant-a",
    paymentId: payment.id,
    paymentAttemptId: paypalAttempt.id,
    providerReference: paypalAuthorized.providerReference,
    idempotencyKey: idempotencyKey("logical-payment-capture"),
  })));
  assert.equal(stripeGateway.economicCaptures, 0);
  assert.equal(paypalGateway.economicCaptures, 1);
});

test("PayPal manifest, central Ops, and checkout observability stay contained and privacy safe", () => {
  assert.equal(paypalModuleManifest.id, "paypal-payments");
  assert.deepEqual(paypalModuleManifest.dependencies.required, ["payments"]);
  const decline = createPayPalOperationalEvent({
    eventId: "paypal-decline",
    condition: "DECLINE",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    attemptId: "attempt-a",
    correlationId: "payment-a",
    failureCode: "PAYMENT_DENIED",
  });
  assert.equal(decline.severity, "GENERAL");
  const unknown = createPayPalOperationalEvent({
    eventId: "paypal-unknown",
    condition: "UNKNOWN_OUTCOME",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    attemptId: "attempt-a",
    correlationId: "payment-a",
  });
  assert.equal(unknown.severity, "RED_FLAG");
  assert.deepEqual(Object.keys(unknown.metadata).sort(), ["condition", "provider"]);
  const switched = createCheckoutFunnelEvent({
    eventId: "paypal-switch",
    action: "METHOD_SWITCHED",
    outcome: "SWITCHED",
    occurredAt: new Date().toISOString(),
    scope: tenantScope("tenant-a"),
    checkoutId: "checkout-a",
    correlationId: "payment-a",
    provider: "paypal",
    method: "paypal-wallet",
  });
  assert.equal(switched.metadata.outcome, "SWITCHED");
  assert.notEqual(switched.metadata.outcome, "ABANDONED");
});

externalAcceptanceTest("real PayPal Sandbox order initiation enters canonical application orchestration", async () => {
  const identity = await prisma.$queryRawUnsafe("SELECT current_database() AS database, current_user AS user");
  assert.equal(identity[0].database, process.env.COMMERCE_TEST_DATABASE ?? "fafo_foundation_commerce_v1d_test");
  assert.equal(identity[0].user, process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test");

  const runtime = createCommerceRuntime(projectEnvironment(), prisma);
  const paymentId = `${externalPrefix}-p`;
  const checkoutId = `${externalPrefix}-c`;
  const attemptId = `${externalPrefix}-a`;
  const prepared = await runtime.preparePayPalOrder({
    amountMinor: 100,
    currency: "CAD",
    idempotencyKey: `${externalPrefix}-prepare`,
    correlation: {
      tenantId: externalTenantId,
      paymentId,
      paymentAttemptId: attemptId,
      checkoutId,
    },
    returnUrl: "http://localhost:3000/paypal/return",
    cancelUrl: "http://localhost:3000/paypal/cancel",
  });
  assert.ok(prepared.orderId);
  assert.equal(new URL(prepared.payerActionUrl).hostname.endsWith("sandbox.paypal.com"), true);

  const evidence = await runtime.payments.authorize({
    tenantId: externalTenantId,
    paymentId,
    checkoutId,
    attemptId,
    sequence: 1,
    provider: "paypal",
    method: "paypal-wallet",
    origin: "INITIAL",
    amount: createMoney(100, "CAD"),
    paymentMethodReference: prepared.orderId,
    idempotencyKey: `${externalPrefix}-authorize`,
    occurredAt: new Date().toISOString(),
  });
  assert.equal(evidence.state, "REQUIRES_ACTION");

  const attempts = await runtime.commerce.paymentAttempts(externalTenantId, paymentId);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].state, "REQUIRES_ACTION");
  const events = await runtime.commerce.events(externalTenantId, paymentId);
  assert.equal(events.some(({ eventType }) => eventType === "commerce.payment.provider_evidence"), true);
  assert.equal(events.some(({ eventType }) => eventType === "commerce.checkout.authentication_started"), true);
});
