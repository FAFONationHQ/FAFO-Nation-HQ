import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaCommerceAdapter } from "../../lib/commerce-prisma-adapter.ts";
import { createCommerceRuntime } from "../../lib/commerce-runtime.ts";
import { projectCustomerStatus } from "../../lib/foundation/commerce/core.ts";
import { PaymentProviderAdmissionError } from "../../lib/foundation/commerce/payment-runtime.ts";
import { PersistenceConflictError } from "../../lib/foundation/commerce/persistence.ts";
import { defineControlPlaneAuthoritySubject } from "../../lib/foundation/control-plane-authorization.ts";
import {
  createPlatformEvent,
} from "../../lib/foundation/events.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";
import { encodePayPalCorrelation } from "../../lib/integrations/paypal/index.ts";
import {
  PrismaModuleHealthRepository,
  PrismaOpsEventIngestion,
  PrismaPlatformEventRepository,
} from "../../lib/platform-prisma-runtime.ts";

const prisma = new PrismaClient();
const db = new PrismaCommerceAdapter(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE
  ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = `v1d-postgres-${process.pid}`;
const id = (name) => `${prefix}-${name}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
const healthEvidence = (overrides = {}) => ({
  evidenceRef: id("health-evidence-1"),
  observedAt: "2026-08-23T18:41:00.000Z",
  freshUntil: "2099-08-23T18:41:00.000Z",
  implementationRef: "foundation@1.0.0",
  requiredDependenciesHealthy: true,
  dependencyAssessmentRef: id("dependency-assessment-1"),
  dependenciesAssessedAt: "2026-08-23T18:41:01.000Z",
  decisionActorRef: id("operator-1"),
  decisionServiceRef: "service://module-health",
  ...overrides,
});
const exactHealthAuthority = ({
  actions,
  initiatedBy,
  tenantId,
  canonicalModuleId,
  capabilityId,
}) => {
  const actorKind = initiatedBy === "OPERATOR" ? "HUMAN" : "SERVICE";
  const scope = tenantId ? "TENANT" : "GLOBAL";
  return {
    authority: defineControlPlaneAuthoritySubject({
      subjectId: `${actorKind.toLowerCase()}:commerce-v1d-health-fixture`,
      actorKind,
      grants: actions.map((action) => ({
        action,
        actorKind,
        scope,
        ...(tenantId ? { tenantId } : {}),
        canonicalModuleId,
        capabilityId,
      })),
    }),
  };
};
const qualifyWebhookCapability = async (
  runtime,
  tenantId,
  moduleId,
  canonicalModuleId,
  capabilityId,
) => {
  const current = await runtime.health.current(moduleId, tenantId, capabilityId);
  await runtime.health.transition({
    ...current,
    state: "HEALTHY",
    operationalState: "ENABLED",
    reasonCode: "TEST_PROVIDER_QUALIFIED",
    changedAt: "2026-09-12T11:30:00.000Z",
    evidence: healthEvidence({
      evidenceRef: id(`${capabilityId}-evidence`),
      implementationRef: `test://${canonicalModuleId}/${capabilityId}`,
      dependencyAssessmentRef: id(`${capabilityId}-dependencies`),
    }),
  }, exactHealthAuthority({
    actions: ["enable", "reenter"],
    initiatedBy: "SYSTEM",
    tenantId,
    canonicalModuleId,
    capabilityId,
  }));
};
const event = (
  name,
  transactionId,
  sequence,
  eventType = "commerce.order.lifecycle",
  tenantId = tenantA,
  resourceType = "ORDER",
) => ({
  eventId: id(name),
  eventType,
  eventVersion: 1,
  occurredAt: new Date(1_787_440_000_000 + sequence * 1000).toISOString(),
  sourceModule: "commerce-orders",
  scope: { kind: "TENANT", tenantId },
  resource: { type: resourceType, id: transactionId },
  correlationId: id("correlation"),
  severity: "GENERAL",
  classification: "DOMAIN",
  metadata: { source: "fake-provider" },
  restrictedContextRef: id("restricted-context"),
  provenance: { kind: "PROVIDER", reference: "fake-provider" },
  transactionId,
  sequence,
  payload: { source: "fake-provider" },
});
const cart = (name = "cart", tenantId = tenantA) => ({
  tenantId,
  id: id(name),
  version: 1,
  ownerKind: "GUEST",
  ownerRef: id("guest"),
  snapshot: {
    items: [{
      title: "Original tee",
      unitPriceMinor: 2500,
      currency: "CAD",
      configuration: { kind: "CUSTOM_BUILD", reference: "build-v1" },
    }],
  },
});
const order = (name = "order", tenantId = tenantA) => ({
  tenantId,
  id: id(name),
  version: 1,
  checkoutId: id("checkout"),
  cartVersion: 2,
  orderState: "SUBMITTED",
  paymentState: "PENDING",
  fulfillmentState: "NOT_REQUESTED",
  productionState: "WAITING",
  shipmentState: "NOT_SHIPPED",
  subtotalMinor: 2500,
  currency: "CAD",
  snapshot: {
    title: "Original tee",
    personalization: { reference: "personal-v1" },
    configuration: { kind: "CUSTOM_BUILD", reference: "build-v1" },
  },
  items: [{
    id: id(`${name}-item`),
    snapshot: {
      title: "Original tee",
      quantity: 1,
      unitPriceMinor: 2500,
      currency: "CAD",
      configuration: { kind: "CUSTOM_BUILD", reference: "build-v1" },
    },
  }],
});
const idempotency = (name, fingerprint, tenantId = tenantA) => ({
  tenantId,
  key: id(name),
  operation: "ORDER_CREATE",
  fingerprint,
  state: "COMPLETED",
});

beforeAll(async () => {
  const identity = await prisma.$queryRawUnsafe(
    "SELECT current_database() AS database, current_user AS user",
  );
  assert.equal(identity[0].database, expectedDatabase);
  assert.equal(identity[0].user, expectedDatabaseUser);
});

afterAll(async () => {
  await prisma.platformEvent.deleteMany({
    where: { OR: [
      { tenantId: { startsWith: prefix } },
      { id: { contains: prefix } },
    ] },
  });
  await prisma.platformOpsEvent.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.platformModuleHealth.deleteMany({
    where: { OR: [
      { tenantId: { startsWith: prefix } },
      { capabilityId: { startsWith: prefix } },
    ] },
  });
  await prisma.platformModuleConfiguration.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceProviderEvent.deleteMany({ where: { tenantId: { startsWith: prefix } } });
  await prisma.commercePaymentAttempt.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commercePayment.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceOrderItem.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceEvent.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceManualReview.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceOperation.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceIdempotency.deleteMany({ where: { key: { startsWith: prefix } } });
  await prisma.commerceOrder.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceCheckoutSession.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.commerceCart.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.$disconnect();
});

test("PostgreSQL cart and checkout persist, reject stale writes, and enforce tenant reads", async () => {
  const saved = await db.saveCart(cart());
  const second = await db.saveCart(
    { ...cart(), version: saved.version, snapshot: { ...saved.snapshot, quantity: 2 } },
    saved.version,
  );
  assert.equal(second.version, 2);
  await assert.rejects(
    () => db.saveCart({ ...cart(), version: saved.version }, saved.version),
    (error) => error instanceof PersistenceConflictError && error.code === "STALE_VERSION",
  );
  const restarted = new PrismaCommerceAdapter(prisma);
  assert.equal((await restarted.getCart(tenantA, saved.id)).version, 2);
  assert.equal(await restarted.getCart(tenantB, saved.id), null);

  const checkout = {
    tenantId: tenantA,
    id: id("checkout"),
    cartId: saved.id,
    cartVersion: 2,
    state: "READY",
    idempotencyKey: id("checkout-key"),
    fingerprint: "guest-cart-v2",
    readiness: { inventory: "NOT_REQUIRED", account: "GUEST" },
    expiresAt: new Date("2026-08-24T00:00:00.000Z"),
  };
  const [left, right] = await Promise.all([
    db.submitCheckout(checkout),
    restarted.submitCheckout({ ...checkout, id: id("checkout-retry") }),
  ]);
  assert.equal(left.id, right.id);
  await assert.rejects(
    () => restarted.submitCheckout({
      ...checkout,
      id: id("checkout-conflict"),
      fingerprint: "other-cart",
    }),
    PersistenceConflictError,
  );

  const tenantBCart = await db.saveCart(cart("cart-b", tenantB));
  await db.submitCheckout({
    ...checkout,
    tenantId: tenantB,
    id: id("checkout-b"),
    cartId: tenantBCart.id,
    idempotencyKey: checkout.idempotencyKey,
  });
});

test("PostgreSQL order snapshots and order/event/idempotency writes remain atomic", async () => {
  const record = order();
  const recordIdempotency = idempotency(
    "order-key",
    `${record.checkoutId}:2`,
  );
  const created = await db.createOrder({
    ...record,
    idempotency: recordIdempotency,
    event: event("order-created", record.id, 1),
  });
  assert.equal(created.result.orderId, record.id);
  const restart = new PrismaCommerceAdapter(prisma);
  const persisted = await restart.getOrder(tenantA, record.id);
  assert.equal(persisted.snapshot.configuration.reference, "build-v1");
  assert.equal(persisted.items[0].snapshot.configuration.kind, "CUSTOM_BUILD");
  assert.equal(persisted.subtotalMinor, 2500);
  assert.equal(await restart.getOrder(tenantB, record.id), null);
  const persistedEvent = (await restart.events(tenantA, record.id))[0];
  assert.equal(persistedEvent.sourceModule, "commerce-orders");
  assert.equal(persistedEvent.resourceType, "ORDER");
  assert.equal(persistedEvent.resourceId, record.id);
  assert.equal(persistedEvent.severity, "GENERAL");
  assert.deepEqual(persistedEvent.metadata, { source: "fake-provider" });
  assert.equal(persistedEvent.restrictedContextRef, id("restricted-context"));

  const again = await restart.createOrder({
    ...record,
    idempotency: recordIdempotency,
    event: event("order-created-retry", record.id, 2),
  });
  assert.equal(again.result.orderId, record.id);
  await assert.rejects(
    () => restart.createOrder({
      ...record,
      idempotency: { ...recordIdempotency, fingerprint: "conflict" },
      event: event("ignored", record.id, 3),
    }),
    PersistenceConflictError,
  );

  const rollbackOrder = order("rollback");
  await assert.rejects(() => prisma.$transaction(async (tx) => {
    await tx.commerceOrder.create({
      data: {
        tenantId: tenantA,
        id: rollbackOrder.id,
        checkoutId: rollbackOrder.checkoutId,
        cartVersion: 1,
        orderState: "SUBMITTED",
        paymentState: "PENDING",
        fulfillmentState: "NOT_REQUESTED",
        productionState: "WAITING",
        shipmentState: "NOT_SHIPPED",
        subtotalMinor: 1,
        currency: "CAD",
        snapshot: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    throw new Error("injected rollback");
  }));
  assert.equal(await db.getOrder(tenantA, rollbackOrder.id), null);
});

test("concurrent PostgreSQL order creation returns one durable logical order", async () => {
  const first = order("concurrent-first");
  const second = order("concurrent-second");
  const key = idempotency("concurrent-order-key", "concurrent");
  const [left, right] = await Promise.all([
    db.createOrder({
      ...first,
      idempotency: key,
      event: event("concurrent-first", first.id, 1),
    }),
    new PrismaCommerceAdapter(prisma).createOrder({
      ...second,
      idempotency: key,
      event: event("concurrent-second", second.id, 1),
    }),
  ]);
  const orderId = left.result.orderId;
  const candidateOrderIds = [first.id, second.id];
  const persisted = await new PrismaCommerceAdapter(prisma).getOrder(tenantA, orderId);
  const savedIdempotency = await prisma.commerceIdempotency.findUniqueOrThrow({
    where: { tenantId_key: { tenantId: tenantA, key: key.key } },
  });
  assert.equal(left.result.orderId, right.result.orderId);
  assert.equal(await prisma.commerceOrder.count({
    where: { tenantId: tenantA, id: { in: candidateOrderIds } },
  }), 1);
  assert.equal(persisted?.id, orderId);
  assert.equal(await prisma.commerceOrderItem.count({ where: { tenantId: tenantA, orderId } }), 1);
  assert.equal(await prisma.commerceEvent.count({
    where: { tenantId: tenantA, orderId: { in: candidateOrderIds } },
  }), 1);
  assert.equal((await db.events(tenantA, orderId)).length, 1);
  assert.deepEqual(savedIdempotency.result, { orderId });
  assert.equal(await prisma.commerceOperation.count({ where: { tenantId: tenantA, orderId } }), 0);
});

test("state and event rollback together while replay and stale streams cannot regress", async () => {
  const record = order("atomic");
  await db.createOrder({
    ...record,
    idempotency: idempotency("atomic-key", "atomic"),
    event: event("atomic-order", record.id, 1),
  });
  await assert.rejects(() => prisma.$transaction(async (tx) => {
    await tx.commerceOrder.update({
      where: { id: record.id },
      data: { paymentState: "CAPTURED" },
    });
    throw new Error("required event persistence failed");
  }));
  const restarted = new PrismaCommerceAdapter(prisma);
  assert.equal((await restarted.getOrder(tenantA, record.id)).paymentState, "PENDING");
  assert.equal((await restarted.events(tenantA, record.id)).length, 1);
  const delivered = {
    ...event("provider-delivered", record.id, 2, "shipmentState"),
    field: "shipmentState",
    state: "DELIVERED",
  };
  assert.equal(await restarted.applyLifecycleEvent(delivered), true);
  const afterReplay = new PrismaCommerceAdapter(prisma);
  assert.equal(await afterReplay.applyLifecycleEvent(delivered), false);
  assert.equal((await afterReplay.events(tenantA, record.id)).filter(
    ({ id: eventId }) => eventId === delivered.eventId,
  ).length, 1);
  assert.equal(await afterReplay.applyLifecycleEvent({
    ...event("shipment-stale", record.id, 1, "shipmentState"),
    field: "shipmentState",
    state: "IN_TRANSIT",
  }), false);
  assert.equal(await afterReplay.applyLifecycleEvent({
    ...event("production-complete", record.id, 3, "productionState"),
    field: "productionState",
    state: "COMPLETE",
  }), true);
  assert.equal(await new PrismaCommerceAdapter(prisma).applyLifecycleEvent({
    ...event("production-stale", record.id, 2, "productionState"),
    field: "productionState",
    state: "IN_PRODUCTION",
  }), false);
  const final = await new PrismaCommerceAdapter(prisma).getOrder(tenantA, record.id);
  assert.equal(final.shipmentState, "DELIVERED");
  assert.equal(final.productionState, "COMPLETE");
  assert.equal(projectCustomerStatus({
    order: final.orderState,
    payment: final.paymentState,
    fulfillment: final.fulfillmentState,
    production: final.productionState,
    shipment: final.shipmentState,
  }).completed.includes("SHIPMENT_DELIVERED"), true);
});

test("fake-payment and fake-fulfillment recovery remains idempotent and restart safe", async () => {
  const record = order("flow");
  await db.createOrder({
    ...record,
    idempotency: idempotency("flow-order", "flow"),
    event: event("flow-order", record.id, 1),
  });
  const payment = {
    tenantId: tenantA,
    id: id("payment-operation"),
    orderId: record.id,
    kind: "PAYMENT_CAPTURE",
    provider: "fake-payment",
    idempotencyKey: id("pay-key"),
    state: "UNKNOWN",
    reconciliation: "RESPONSE_LOST",
    diagnostic: { providerEffect: "CAPTURED" },
    event: event("payment-lost", record.id, 2, "PAYMENT"),
  };
  const [first, duplicate] = await Promise.all([
    db.executeOperation(payment),
    db.executeOperation({
      ...payment,
      id: id("payment-race"),
      event: event("payment-race", record.id, 3, "PAYMENT"),
    }),
  ]);
  assert.equal(first.id, duplicate.id);
  await db.reconcileOperation(
    tenantA,
    payment.idempotencyKey,
    "CAPTURED",
    "RECONCILED_AFTER_RESTART",
  );
  const restarted = new PrismaCommerceAdapter(prisma);
  const fulfillment = {
    tenantId: tenantA,
    id: id("fulfillment"),
    orderId: record.id,
    kind: "FULFILLMENT_SUBMISSION",
    provider: "fake-fulfillment",
    idempotencyKey: id("fulfill-key"),
    state: "UNKNOWN",
    reconciliation: "RESPONSE_LOST",
    diagnostic: { providerEffect: "ACCEPTED" },
    event: event("fulfillment-lost", record.id, 4, "FULFILLMENT"),
  };
  await restarted.executeOperation(fulfillment);
  await restarted.reconcileOperation(
    tenantA,
    fulfillment.idempotencyKey,
    "ACCEPTED",
    "RECONCILED_AFTER_RESTART",
  );
  for (const [sequence, name, field, state] of [
    [5, "authorized", "paymentState", "AUTHORIZED"],
    [6, "captured", "paymentState", "CAPTURED"],
    [7, "accepted", "fulfillmentState", "ACCEPTED"],
    [8, "pre-production", "productionState", "PRE_PRODUCTION"],
    [9, "in-production", "productionState", "IN_PRODUCTION"],
    [10, "production-complete", "productionState", "COMPLETE"],
    [11, "preparing", "shipmentState", "PREPARING"],
    [12, "shipped", "shipmentState", "SHIPPED"],
    [13, "transit", "shipmentState", "IN_TRANSIT"],
    [14, "out", "shipmentState", "OUT_FOR_DELIVERY"],
    [15, "delivered", "shipmentState", "DELIVERED"],
    [16, "complete", "orderState", "COMPLETED"],
  ]) {
    assert.equal(await restarted.applyLifecycleEvent({
      ...event(`flow-${name}`, record.id, sequence, field),
      field,
      state,
    }), true);
  }
  assert.equal(await restarted.applyLifecycleEvent({
    ...event("flow-stale", record.id, 14, "shipmentState"),
    field: "shipmentState",
    state: "IN_TRANSIT",
  }), false);
  await restarted.saveReview({
    tenantId: tenantA,
    id: id("review"),
    orderId: record.id,
    reason: "response was lost",
    operatorActionRequired: true,
  });
  const final = await restarted.getOrder(tenantA, record.id);
  assert.equal(final.orderState, "COMPLETED");
  assert.equal(final.shipmentState, "DELIVERED");
  assert.equal(final.productionState, "COMPLETE");
  assert.equal((await restarted.events(tenantA, record.id)).length, 15);
  assert.equal((await restarted.reviews(tenantA, record.id))[0].operatorActionRequired, true);
});

test("one logical payment persists Stripe to PayPal switching without duplicate purchase", async () => {
  const payment = await db.createPayment({
    tenantId: tenantA,
    id: id("logical-payment"),
    checkoutId: id("checkout"),
    state: "PENDING",
  });
  const first = {
    tenantId: tenantA,
    id: id("attempt-1"),
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "stripe",
    method: "card",
    origin: "INITIAL",
    state: "DECLINED",
    idempotencyKey: id("attempt-key-1"),
    reconciliation: "FINAL",
    event: event(
      "attempt-event-1",
      payment.id,
      1,
      "commerce.payment.attempted",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  };
  await db.createPaymentAttempt(first);
  await db.createPaymentAttempt({
    ...first,
    id: id("attempt-2"),
    sequence: 2,
    provider: "paypal",
    method: "paypal-wallet",
    origin: "METHOD_SWITCH",
    previousAttemptId: first.id,
    state: "AUTHORIZED",
    idempotencyKey: id("attempt-key-2"),
    event: event(
      "attempt-event-2",
      payment.id,
      2,
      "commerce.payment.method_switched",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  });
  const attempts = await db.paymentAttempts(tenantA, payment.id);
  assert.deepEqual(attempts.map(({ provider, method }) => [provider, method]), [
    ["stripe", "card"],
    ["paypal", "paypal-wallet"],
  ]);
  assert.deepEqual(attempts.map(({ origin, previousAttemptId }) => [origin, previousAttemptId]), [
    ["INITIAL", null],
    ["METHOD_SWITCH", first.id],
  ]);
  assert.equal(await prisma.commercePayment.count({
    where: { tenantId: tenantA, checkoutId: payment.checkoutId },
  }), 1);
  assert.equal((await db.paymentAttempts(tenantB, payment.id)).length, 0);

  const otherTenantPayment = await db.createPayment({
    tenantId: tenantB,
    id: id("logical-payment-b"),
    checkoutId: id("checkout-b"),
    state: "PENDING",
  });
  assert.equal(otherTenantPayment.tenantId, tenantB);
});

test("module configuration persistence remains tenant and environment scoped", async () => {
  const base = {
    environment: "preview",
    moduleId: "commerce-payments",
    enabled: true,
    version: 1,
    configuration: { recommendedMethod: "card" },
    secretReferences: { providerKey: "vault://payment-key" },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await prisma.platformModuleConfiguration.createMany({
    data: [
      {
        ...base,
        id: id("module-config-a"),
        scopeKey: `tenant:${tenantA}`,
        tenantId: tenantA,
      },
      {
        ...base,
        id: id("module-config-b"),
        scopeKey: `tenant:${tenantB}`,
        tenantId: tenantB,
      },
    ],
  });
  const tenantAConfigurations = await prisma.platformModuleConfiguration.findMany({
    where: { tenantId: tenantA, environment: "preview" },
  });
  assert.deepEqual(tenantAConfigurations.map(({ tenantId }) => tenantId), [tenantA]);
  assert.equal(await prisma.platformModuleConfiguration.count({
    where: { moduleId: "commerce-payments", environment: "preview" },
  }), 2);
});

const stripeEvent = ({
  name,
  payment,
  attempt,
  occurredAt,
  targetAttemptState,
  targetPaymentState,
  tenantId = tenantA,
  canonicalEventId,
}) => ({
  tenantId,
  provider: "stripe",
  providerEventId: id(name),
  providerObjectId: attempt.providerRef,
  eventType: `payment_intent.${name}`,
  paymentId: payment.id,
  attemptId: attempt.id,
  orderId: attempt.orderId,
  targetAttemptState,
  targetPaymentState,
  providerOccurredAt: new Date(occurredAt),
  diagnostic: { failureCode: targetAttemptState === "DECLINED" ? "card_declined" : undefined },
  canonicalEvent: {
    ...event(
      canonicalEventId ?? `canonical-${name}`,
      payment.id,
      Math.floor(new Date(occurredAt).getTime() / 1000),
      "commerce.payment.provider_evidence",
      tenantId,
      "PAYMENT_ATTEMPT",
    ),
    sourceModule: "stripe-payments",
    resource: { type: "PAYMENT_ATTEMPT", id: attempt.id },
  },
});

const createStripeAttempt = async (name, tenantId = tenantA) => {
  const payment = await db.createPayment({
    tenantId,
    id: id(`${name}-payment`),
    checkoutId: id(`${name}-checkout`),
    state: "PENDING",
  });
  const attempt = await db.createPaymentAttempt({
    tenantId,
    id: id(`${name}-attempt`),
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "stripe",
    method: "card",
    origin: "INITIAL",
    state: "ATTEMPTED",
    providerRef: id(`${name}-intent`),
    idempotencyKey: id(`${name}-authorize`),
    reconciliation: "PENDING",
    event: event(
      `${name}-attempted`,
      payment.id,
      1,
      "commerce.payment.attempted",
      tenantId,
      "PAYMENT_ATTEMPT",
    ),
  });
  return { payment, attempt };
};

test("verified provider evidence survives restart, dedupes replay, and cannot regress state", async () => {
  const { payment, attempt } = await createStripeAttempt("provider-lifecycle");
  const authorizedAt = "2026-08-23T18:00:10.000Z";
  const authorized = stripeEvent({
    name: "amount_capturable_updated",
    payment,
    attempt,
    occurredAt: authorizedAt,
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  });
  assert.equal(await db.applyProviderPaymentEvent(authorized), "APPLIED");

  const restartedClient = new PrismaClient();
  const restarted = new PrismaCommerceAdapter(restartedClient);
  assert.equal(await restarted.applyProviderPaymentEvent(authorized), "DUPLICATE");
  const stale = stripeEvent({
    name: "payment_failed",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:00:09.000Z",
    targetAttemptState: "DECLINED",
    targetPaymentState: "FAILED",
  });
  assert.equal(await restarted.applyProviderPaymentEvent(stale), "IGNORED_STALE");
  const captured = stripeEvent({
    name: "succeeded",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:00:11.000Z",
    targetAttemptState: "CAPTURED",
    targetPaymentState: "CAPTURED",
  });
  assert.equal(await restarted.applyProviderPaymentEvent(captured), "APPLIED");
  const impossible = stripeEvent({
    name: "late_authorized",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:00:12.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  });
  assert.equal(await restarted.applyProviderPaymentEvent(impossible), "FLAGGED_IMPOSSIBLE");
  const unmapped = stripeEvent({
    name: "unmapped",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:00:13.000Z",
  });
  assert.equal(await restarted.applyProviderPaymentEvent(unmapped), "IGNORED_UNMAPPED");

  const savedAttempt = (await restarted.paymentAttempts(tenantA, payment.id))[0];
  const savedPayment = await prisma.commercePayment.findUnique({ where: { id: payment.id } });
  assert.equal(savedAttempt.state, "CAPTURED");
  assert.equal(savedPayment.state, "CAPTURED");
  assert.deepEqual(
    (await restarted.providerEvents(tenantA, attempt.id)).map(({ disposition }) => disposition),
    ["IGNORED_STALE", "APPLIED", "APPLIED", "FLAGGED_IMPOSSIBLE", "IGNORED_UNMAPPED"],
  );
  await restartedClient.$disconnect();
});

test("distinct same-second provider events are transition-evaluated while replay and regression stay protected", async () => {
  const { payment, attempt } = await createStripeAttempt("same-second-provider-events");
  const occurredAt = "2026-08-23T18:30:10.000Z";
  const authorized = stripeEvent({
    name: "same-second-authorized",
    payment,
    attempt,
    occurredAt,
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  });
  const captured = stripeEvent({
    name: "same-second-captured",
    payment,
    attempt,
    occurredAt,
    targetAttemptState: "CAPTURED",
    targetPaymentState: "CAPTURED",
  });
  assert.equal(await db.applyProviderPaymentEvent(authorized), "APPLIED");
  assert.equal(await db.applyProviderPaymentEvent(captured), "APPLIED");
  assert.equal(await db.applyProviderPaymentEvent(captured), "DUPLICATE");
  assert.equal(await db.applyProviderPaymentEvent(stripeEvent({
    name: "same-second-regression",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:30:09.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  })), "IGNORED_STALE");
  assert.equal((await db.paymentAttempts(tenantA, payment.id))[0].state, "CAPTURED");
});

test("durable module health enforces validated recovery and shared Ops ingestion", async () => {
  const health = new PrismaModuleHealthRepository(prisma);
  const ops = new PrismaOpsEventIngestion(prisma);
  const moduleId = "NRDC-MOD-0003";
  const capabilityId = id("control-plane.health");
  const initial = await health.current(moduleId, tenantA, capabilityId);
  assert.equal(initial.state, "UNCERTAIN");
  assert.equal(initial.operationalState, "DISABLED");
  assert.equal(initial.reasonCode, "NO_HEALTH_EVIDENCE");
  assert.equal(initial.canonicalModuleId, moduleId);
  assert.equal(initial.capabilityId, capabilityId);
  const contained = await health.transition({
    ...initial,
    state: "QUARANTINED",
    operationalState: "ENABLED",
    reasonCode: "SYSTEMIC_FAILURE",
    changedAt: "2026-08-23T18:40:00.000Z",
  }, exactHealthAuthority({
    actions: ["enable", "quarantine"],
    initiatedBy: "SYSTEM",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  assert.equal((await health.current(moduleId, tenantA, capabilityId)).state, "QUARANTINED");
  await assert.rejects(() => health.transition({
    ...contained,
    state: "HEALTHY",
    initiatedBy: "OPERATOR",
    changedAt: "2026-08-23T18:41:00.000Z",
    evidence: healthEvidence(),
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })));
  const recovering = await health.transition({
    ...contained,
    state: "RECOVERING",
    initiatedBy: "OPERATOR",
    changedAt: "2026-08-23T18:42:00.000Z",
  }, exactHealthAuthority({
    actions: ["recovery.initiate"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  await assert.rejects(() => health.transition({
    ...recovering,
    state: "HEALTHY",
    changedAt: "2026-08-23T18:42:30.000Z",
    evidence: healthEvidence(),
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })));
  const requalifying = await health.transition({
    ...recovering,
    state: "REQUALIFYING",
    changedAt: "2026-08-23T18:43:00.000Z",
    recoveryValidation: {
      outcome: "PASSED",
      validatedAt: "2026-08-23T18:43:00.000Z",
      validatorRef: id("recovery-check"),
    },
  }, exactHealthAuthority({
    actions: ["requalify"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  await assert.rejects(() => health.transition({
    ...requalifying,
    state: "HEALTHY",
    changedAt: "2026-08-23T18:43:30.000Z",
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })));
  const qualified = await health.transition({
    ...requalifying,
    state: "HEALTHY",
    changedAt: "2026-08-23T18:44:00.000Z",
    evidence: healthEvidence(),
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  assert.equal(qualified.state, "HEALTHY");

  const secondCapability = await health.current(moduleId, tenantA, id("control-plane.containment"));
  assert.notEqual(secondCapability.capabilityId, capabilityId);
  assert.equal(secondCapability.state, "UNCERTAIN");
  const otherTenant = await health.current(moduleId, tenantB, capabilityId);
  assert.equal(otherTenant.tenantId, tenantB);
  assert.equal(otherTenant.state, "UNCERTAIN");
  const reloaded = await new PrismaModuleHealthRepository(prisma)
    .current(moduleId, tenantA, capabilityId);
  assert.equal(reloaded.state, "HEALTHY");
  assert.deepEqual(reloaded.evidence, healthEvidence());
  assert.equal(reloaded.version, requalifying.version + 1);
  const stale = await new PrismaModuleHealthRepository(prisma)
    .current(moduleId, tenantA, capabilityId, new Date("2100-01-01T00:00:00.000Z"));
  assert.equal(stale.state, "STALE");
  assert.equal((await prisma.platformModuleHealth.findUnique({
    where: {
      scopeKey_canonicalModuleId_capabilityId: {
        scopeKey: `tenant:${tenantA}`,
        canonicalModuleId: moduleId,
        capabilityId,
      },
    },
  })).state, "HEALTHY");
  await assert.rejects(() => health.transition({
    ...stale,
    state: "HEALTHY",
    changedAt: "2100-01-01T00:01:00.000Z",
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })));
  const refreshed = await health.transition({
    ...stale,
    state: "HEALTHY",
    changedAt: "2100-01-01T00:01:00.000Z",
    evidence: healthEvidence({
      evidenceRef: id("health-evidence-2"),
      observedAt: "2100-01-01T00:00:30.000Z",
      freshUntil: "2100-01-01T00:10:00.000Z",
      dependencyAssessmentRef: id("dependency-assessment-2"),
      dependenciesAssessedAt: "2100-01-01T00:00:31.000Z",
    }),
  }, exactHealthAuthority({
    actions: ["reenter"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  assert.equal(refreshed.state, "HEALTHY");
  await assert.rejects(() => health.transition({
    ...requalifying,
    state: "FAILED",
    changedAt: "2100-01-01T00:02:00.000Z",
  }, exactHealthAuthority({
    actions: ["transition"],
    initiatedBy: "OPERATOR",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })), /Concurrent module health transition detected/);

  const general = createPlatformEvent({
    eventId: id("ops-general"),
    eventType: "commerce.payment.provider_decline",
    eventVersion: 1,
    occurredAt: "2026-08-23T18:43:00.000Z",
    sourceModule: moduleId,
    scope: tenantScope(tenantA),
    resource: { type: "PAYMENT_ATTEMPT", id: id("ops-attempt") },
    correlationId: id("ops-payment"),
    severity: "GENERAL",
    classification: "OPERATIONAL",
    metadata: { provider: "stripe" },
    provenance: { kind: "SYSTEM" },
  });
  assert.equal(await ops.ingest(general), null);
  const redFlag = createPlatformEvent({
    ...general,
    eventId: id("ops-red-flag"),
    severity: "RED_FLAG",
    restrictedContextRef: id("ops-restricted-context"),
  });
  const opened = await ops.ingest(redFlag);
  assert.equal(opened.state, "OPEN");
  assert.equal(opened.restrictedContextRef, id("ops-restricted-context"));
  const resolved = await ops.transitionCase({
    sourceEventId: redFlag.eventId,
    sourceModule: redFlag.sourceModule,
    scope: redFlag.scope,
    state: "RESOLVED",
    changedAt: "2026-08-23T18:43:01.000Z",
  });
  assert.equal(resolved.state, "RESOLVED");
  assert.equal((await ops.transitionCase({
    sourceEventId: redFlag.eventId,
    sourceModule: redFlag.sourceModule,
    scope: redFlag.scope,
    state: "VALIDATED",
    changedAt: "2026-08-23T18:43:02.000Z",
  })).state, "VALIDATED");
  assert.equal((await ops.transitionCase({
    sourceEventId: redFlag.eventId,
    sourceModule: redFlag.sourceModule,
    scope: redFlag.scope,
    state: "RESTORED",
    changedAt: "2026-08-23T18:43:03.000Z",
  })).state, "RESTORED");
  assert.equal((await ops.transitionCase({
    sourceEventId: redFlag.eventId,
    sourceModule: redFlag.sourceModule,
    scope: redFlag.scope,
    state: "RESTORED",
    changedAt: "2026-08-23T18:43:04.000Z",
  })).state, "RESTORED");
  assert.equal((await prisma.platformOpsEvent.findMany({
    where: { tenantId: tenantA },
    orderBy: { createdAt: "asc" },
  })).length >= 2, true);
});

test("module health decisions commit atomically to the generic replay-safe Platform Event ledger", async () => {
  const health = new PrismaModuleHealthRepository(prisma);
  const ledger = new PrismaPlatformEventRepository(prisma);
  const moduleId = "NRDC-MOD-0003";
  const capabilityId = id("event-health");
  const initial = await health.current(moduleId, tenantA, capabilityId);
  const opsBefore = await prisma.platformOpsEvent.count({ where: { tenantId: tenantA } });
  const transitioned = await health.transition({
    ...initial,
    state: "QUARANTINED",
    operationalState: "ENABLED",
    reasonCode: "DEPENDENCY_UNAVAILABLE",
    changedAt: "2026-09-08T01:00:00.000Z",
  }, exactHealthAuthority({
    actions: ["enable", "quarantine"],
    initiatedBy: "SYSTEM",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  }));
  const eventId = `health:tenant:${tenantA}:${moduleId}:${capabilityId}:${transitioned.version}`;
  const recovered = await new PrismaPlatformEventRepository(prisma).event(eventId);
  assert.equal(recovered.eventType, "platform.module_health.decision");
  assert.equal(recovered.eventVersion, 1);
  assert.equal(recovered.sourceModule, moduleId);
  assert.equal(recovered.classification, "AUDIT");
  assert.equal(recovered.severity, "GENERAL");
  assert.deepEqual(recovered.scope, tenantScope(tenantA));
  assert.equal(recovered.healthDecision.canonicalModuleId, moduleId);
  assert.equal(recovered.healthDecision.capabilityId, capabilityId);
  assert.equal(recovered.healthDecision.previousEvaluatedHealth, "UNCERTAIN");
  assert.equal(recovered.healthDecision.resultingEvaluatedHealth, "QUARANTINED");
  assert.equal(recovered.healthDecision.resultingOperationalState, "ENABLED");
  assert.equal(recovered.healthDecision.reason, "DEPENDENCY_UNAVAILABLE");
  assert.equal(recovered.healthDecision.decisionTimestamp, "2026-09-08T01:00:00.000Z");
  assert.equal(recovered.healthDecision.resultingCasVersion, transitioned.version);
  assert.equal(recovered.healthDecision.decisionProvenance.kind, "SYSTEM");
  assert.equal(recovered.correlationId, `health:tenant:${tenantA}:${moduleId}:${capabilityId}`);
  assert.equal(recovered.causationId, undefined);
  assert.equal(await prisma.platformOpsEvent.count({ where: { tenantId: tenantA } }), opsBefore);

  const healthBeforeReplay = await health.current(moduleId, tenantA, capabilityId);
  await ledger.publish(recovered);
  await ledger.publish(recovered);
  assert.equal(await prisma.platformEvent.count({ where: { id: eventId } }), 1);
  assert.deepEqual(await health.current(moduleId, tenantA, capabilityId), healthBeforeReplay);
  await assert.rejects(() => ledger.publish({
    ...recovered,
    scope: tenantScope(tenantB),
  }), /Platform Event identity collision/);
  await assert.rejects(() => ledger.publish({
    ...recovered,
    scope: { kind: "GLOBAL" },
  }), /Platform Event identity collision/);
  await assert.rejects(() => ledger.publish({
    ...recovered,
    healthDecision: { ...recovered.healthDecision, capabilityId: id("other-capability") },
  }), /Platform Event identity collision/);

  const eventCount = await prisma.platformEvent.count({ where: { tenantId: tenantA } });
  await assert.rejects(() => health.transition({
    ...initial,
    state: "FAILED",
    operationalState: "ENABLED",
    changedAt: "2026-09-08T01:01:00.000Z",
  }, exactHealthAuthority({
    actions: ["transition"],
    initiatedBy: "SYSTEM",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId,
  })), /Concurrent module health transition detected/);
  assert.equal(await prisma.platformEvent.count({ where: { tenantId: tenantA } }), eventCount);

  const rollbackCapability = id("event-rollback");
  const rollbackInitial = await health.current(moduleId, tenantA, rollbackCapability);
  const collisionId = `health:tenant:${tenantA}:${moduleId}:${rollbackCapability}:${rollbackInitial.version + 1}`;
  const conflicting = createPlatformEvent({
    eventId: collisionId,
    eventType: "platform.module_health.decision",
    eventVersion: 1,
    occurredAt: "2026-09-08T02:00:00.000Z",
    sourceModule: moduleId,
    scope: tenantScope(tenantB),
    resource: { type: "MODULE_HEALTH_CAPABILITY", id: `${moduleId}:${rollbackCapability}` },
    correlationId: id("collision"),
    severity: "GENERAL",
    classification: "AUDIT",
    metadata: { capabilityId: rollbackCapability },
    provenance: { kind: "SYSTEM" },
  });
  await prisma.platformEvent.create({
    data: {
      id: conflicting.eventId,
      scopeKey: `tenant:${tenantB}`,
      tenantId: tenantB,
      sourceModule: conflicting.sourceModule,
      eventType: conflicting.eventType,
      eventVersion: conflicting.eventVersion,
      occurredAt: new Date(conflicting.occurredAt),
      correlationId: conflicting.correlationId,
      envelope: conflicting,
      createdAt: new Date(),
    },
  });
  await assert.rejects(() => health.transition({
    ...rollbackInitial,
    state: "QUARANTINED",
    operationalState: "ENABLED",
    reasonCode: "ROLLBACK_PROOF",
    changedAt: "2026-09-08T02:00:00.000Z",
  }, exactHealthAuthority({
    actions: ["enable", "quarantine"],
    initiatedBy: "SYSTEM",
    tenantId: tenantA,
    canonicalModuleId: moduleId,
    capabilityId: rollbackCapability,
  })), /Platform Event identity collision/);
  const rolledBack = await health.current(moduleId, tenantA, rollbackCapability);
  assert.equal(rolledBack.version, rollbackInitial.version);
  assert.equal(rolledBack.state, rollbackInitial.state);

  const globalCapability = id("global-health");
  const globalInitial = await health.current(moduleId, undefined, globalCapability);
  const globalResult = await health.transition({
    ...globalInitial,
    state: "QUARANTINED",
    operationalState: "ENABLED",
    reasonCode: "GLOBAL_PROOF",
    changedAt: "2026-09-08T03:00:00.000Z",
  }, exactHealthAuthority({
    actions: ["enable", "quarantine"],
    initiatedBy: "SYSTEM",
    canonicalModuleId: moduleId,
    capabilityId: globalCapability,
  }));
  const globalEvent = await ledger.event(
    `health:global:${moduleId}:${globalCapability}:${globalResult.version}`,
  );
  assert.deepEqual(globalEvent.scope, { kind: "GLOBAL" });
  assert.equal((await prisma.platformEvent.findUnique({
    where: { id: globalEvent.eventId },
  })).tenantId, null);
  assert.equal((await health.current(moduleId, tenantB, capabilityId)).state, "UNCERTAIN");
});

test("durable module health normalizes every legacy runtime state without inferring healthy", async () => {
  const health = new PrismaModuleHealthRepository(prisma);
  const cases = [
    ["ACTIVE", "UNCERTAIN", "ENABLED", "LEGACY_ACTIVE_UNQUALIFIED"],
    ["CONTAINED", "QUARANTINED", "ENABLED", undefined],
    ["RECOVERY_VALIDATION", "REQUALIFYING", "ENABLED", undefined],
    ["DEGRADED", "UNCERTAIN", "ENABLED", "NO_HEALTH_EVIDENCE"],
    ["QUARANTINED", "QUARANTINED", "ENABLED", undefined],
    ["DISABLED", "UNCERTAIN", "DISABLED", "LEGACY_DISABLED_WITHOUT_HEALTH_EVIDENCE"],
  ];

  for (const [legacyState, expectedState, expectedOperationalState, expectedReason] of cases) {
    const capabilityId = id(`legacy-${legacyState.toLowerCase()}`);
    await prisma.platformModuleHealth.create({
      data: {
        id: id(`legacy-row-${legacyState.toLowerCase()}`),
        scopeKey: `tenant:${tenantA}`,
        tenantId: tenantA,
        moduleId: "NRDC-MOD-0003",
        canonicalModuleId: "NRDC-MOD-0003",
        capabilityId,
        state: legacyState,
        operationalState: "ENABLED",
        reasonCode: null,
        initiatedBy: "SYSTEM",
        changedAt: new Date("2026-08-23T18:00:00.000Z"),
        recoveryOutcome: legacyState === "RECOVERY_VALIDATION" ? "PASSED" : null,
        recoveryValidatedAt: legacyState === "RECOVERY_VALIDATION"
          ? new Date("2026-08-23T18:01:00.000Z")
          : null,
        recoveryValidatorRef: legacyState === "RECOVERY_VALIDATION" ? id("legacy-validator") : null,
        version: 7,
        createdAt: new Date("2026-08-23T17:00:00.000Z"),
        updatedAt: new Date("2026-08-23T18:00:00.000Z"),
      },
    });
    const snapshot = await health.current("NRDC-MOD-0003", tenantA, capabilityId);
    assert.equal(snapshot.state, expectedState);
    assert.equal(snapshot.operationalState, expectedOperationalState);
    assert.notEqual(snapshot.state, "HEALTHY");
    assert.equal(snapshot.reasonCode, expectedReason);
    assert.equal(snapshot.version, 7);
    if (legacyState === "RECOVERY_VALIDATION") {
      assert.equal(snapshot.recoveryValidation.validatorRef, id("legacy-validator"));
    }
    if (legacyState === "DEGRADED") {
      assert.equal((await prisma.platformModuleHealth.findUnique({
        where: {
          scopeKey_canonicalModuleId_capabilityId: {
            scopeKey: `tenant:${tenantA}`,
            canonicalModuleId: "NRDC-MOD-0003",
            capabilityId,
          },
        },
      })).state, "DEGRADED");
    }
  }
});

test("application webhook runtime contains Stripe and opens Code Red on impossible evidence", async () => {
  const { payment, attempt } = await createStripeAttempt("runtime-impossible-transition");
  assert.equal(await db.applyProviderPaymentEvent(stripeEvent({
    name: "runtime-authorized",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:50:00.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  })), "APPLIED");
  assert.equal(await db.applyProviderPaymentEvent(stripeEvent({
    name: "runtime-captured",
    payment,
    attempt,
    occurredAt: "2026-08-23T18:50:01.000Z",
    targetAttemptState: "CAPTURED",
    targetPaymentState: "CAPTURED",
  })), "APPLIED");

  const webhookSecret = "whsec_test_runtime_impossible_transition";
  const runtime = createCommerceRuntime({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: "sk_test_runtime_impossible_transition",
    STRIPE_WEBHOOK_SECRET: webhookSecret,
  }, prisma);
  await qualifyWebhookCapability(
    runtime,
    tenantA,
    "stripe-payments",
    "NRDC-MOD-0031",
    "provider-event-ingestion",
  );
  const providerEventId = id("runtime-impossible-provider-event");
  const payload = JSON.stringify({
    id: providerEventId,
    object: "event",
    api_version: null,
    created: Math.floor(new Date("2026-08-23T18:50:02.000Z").getTime() / 1000),
    data: {
      object: {
        id: attempt.providerRef,
        object: "payment_intent",
        metadata: {
          nrdc_tenant_id: tenantA,
          nrdc_payment_id: payment.id,
          nrdc_attempt_id: attempt.id,
          nrdc_checkout_id: payment.checkoutId,
        },
        status: "requires_capture",
        last_payment_error: null,
      },
    },
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type: "payment_intent.amount_capturable_updated",
  });
  const signature = runtime.stripe.gateway.client.webhooks.generateTestHeaderString({
    payload,
    secret: webhookSecret,
  });
  assert.equal(await runtime.ingestStripeWebhook(payload, signature), "FLAGGED_IMPOSSIBLE");
  await assert.rejects(
    runtime.ingestStripeWebhook(payload, signature),
    PaymentProviderAdmissionError,
  );
  assert.equal((await runtime.health.currentIfPresent(
    "NRDC-MOD-0031",
    tenantA,
    "provider-event-ingestion",
  )).state, "QUARANTINED");
  const codeRed = await prisma.platformOpsEvent.findUnique({
    where: { sourceEventId: `stripe:${providerEventId}:impossible-transition` },
  });
  assert.equal(codeRed.severity, "CODE_RED");
  assert.equal(codeRed.caseState, "OPEN");
  assert.equal(await prisma.platformOpsEvent.count({
    where: { sourceEventId: `stripe:${providerEventId}:impossible-transition` },
  }), 1);
  assert.equal((await db.getPayment(tenantA, payment.id)).state, "CAPTURED");
});

test("PayPal authorization and capture evidence reuse the stable authorization reference", async () => {
  const payment = await db.createPayment({
    tenantId: tenantA,
    id: id("paypal-provider-payment"),
    checkoutId: id("paypal-provider-checkout"),
    state: "PENDING",
  });
  const attempt = await db.createPaymentAttempt({
    tenantId: tenantA,
    id: id("paypal-provider-attempt"),
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "paypal",
    method: "paypal-wallet",
    origin: "INITIAL",
    state: "ATTEMPTED",
    providerRef: id("paypal-authorization"),
    idempotencyKey: id("paypal-provider-authorize"),
    reconciliation: "PENDING",
    event: event(
      "paypal-provider-attempted",
      payment.id,
      1,
      "commerce.payment.attempted",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  });
  const providerEvent = (name, occurredAt, targetAttemptState, targetPaymentState) => ({
    tenantId: tenantA,
    provider: "paypal",
    providerEventId: id(`paypal-${name}`),
    providerObjectId: attempt.providerRef,
    eventType: `PAYMENT.${name.toUpperCase()}`,
    paymentId: payment.id,
    attemptId: attempt.id,
    targetAttemptState,
    targetPaymentState,
    providerOccurredAt: new Date(occurredAt),
    canonicalEvent: {
      ...event(
        `paypal-canonical-${name}`,
        payment.id,
        Math.floor(new Date(occurredAt).getTime() / 1000),
        "commerce.payment.provider_evidence",
        tenantA,
        "PAYMENT_ATTEMPT",
      ),
      sourceModule: "paypal-payments",
      resource: { type: "PAYMENT_ATTEMPT", id: attempt.id },
    },
  });
  const authorized = providerEvent(
    "authorization-created",
    "2026-08-24T01:00:00.000Z",
    "AUTHORIZED",
    "AUTHORIZED",
  );
  assert.equal(await db.applyProviderPaymentEvent(authorized), "APPLIED");
  const captured = providerEvent(
    "capture-completed",
    "2026-08-24T01:00:01.000Z",
    "CAPTURED",
    "CAPTURED",
  );
  assert.equal(await db.applyProviderPaymentEvent(captured), "APPLIED");
  assert.equal(await db.applyProviderPaymentEvent(captured), "DUPLICATE");
  assert.equal((await db.paymentAttempts(tenantA, payment.id))[0].state, "CAPTURED");
  assert.equal((await db.providerEvents(tenantA, attempt.id)).length, 2);
  assert.equal((await db.providerEvents(tenantB, attempt.id)).length, 0);
});

test("application webhook runtime contains only PayPal and opens Code Red on impossible evidence", async () => {
  const runtimeTenant = `${prefix}-p`;
  const payment = await db.createPayment({
    tenantId: runtimeTenant,
    id: `${prefix}-q`,
    checkoutId: `${prefix}-r`,
    state: "PENDING",
  });
  const attempt = await db.createPaymentAttempt({
    tenantId: runtimeTenant,
    id: `${prefix}-s`,
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "paypal",
    method: "paypal-wallet",
    origin: "INITIAL",
    state: "ATTEMPTED",
    providerRef: `${prefix}-t`,
    idempotencyKey: id("paypal-runtime-authorize"),
    reconciliation: "PENDING",
    event: event(
      "paypal-runtime-attempted",
      payment.id,
      1,
      "commerce.payment.attempted",
      runtimeTenant,
      "PAYMENT_ATTEMPT",
    ),
  });
  const setupEvent = (name, occurredAt, targetAttemptState, targetPaymentState) => ({
    tenantId: runtimeTenant,
    provider: "paypal",
    providerEventId: id(`paypal-runtime-${name}`),
    providerObjectId: attempt.providerRef,
    eventType: `PAYMENT.${name.toUpperCase()}`,
    paymentId: payment.id,
    attemptId: attempt.id,
    targetAttemptState,
    targetPaymentState,
    providerOccurredAt: new Date(occurredAt),
    canonicalEvent: {
      ...event(
        `paypal-runtime-canonical-${name}`,
        payment.id,
        Math.floor(new Date(occurredAt).getTime() / 1000),
        "commerce.payment.provider_evidence",
        runtimeTenant,
        "PAYMENT_ATTEMPT",
      ),
      sourceModule: "paypal-payments",
      resource: { type: "PAYMENT_ATTEMPT", id: attempt.id },
    },
  });
  assert.equal(await db.applyProviderPaymentEvent(setupEvent(
    "authorization-created",
    "2026-08-24T02:00:00.000Z",
    "AUTHORIZED",
    "AUTHORIZED",
  )), "APPLIED");
  assert.equal(await db.applyProviderPaymentEvent(setupEvent(
    "capture-completed",
    "2026-08-24T02:00:01.000Z",
    "CAPTURED",
    "CAPTURED",
  )), "APPLIED");

  const paypalGateway = {
    async createOrder() { throw new Error("not used"); },
    async authorize() { throw new Error("not used"); },
    async capture() { throw new Error("not used"); },
    async retrieveAuthorization() { throw new Error("not used"); },
    async verifyWebhookSignature() { return true; },
  };
  const runtime = createCommerceRuntime({
    STRIPE_MODE: "TEST",
    STRIPE_SECRET_KEY: "sk_test_paypal_runtime_impossible_transition",
    STRIPE_WEBHOOK_SECRET: "whsec_paypal_runtime_impossible_transition",
    PAYPAL_CLIENT_ID: "sandbox-client-id",
    PAYPAL_CLIENT_SECRET: "sandbox-client-secret",
    PAYPAL_WEBHOOK_ID: "WEBHOOKID123",
  }, prisma, { paypalGateway });
  const providerEventId = id("paypal-runtime-impossible-provider-event");
  const payload = JSON.stringify({
    id: providerEventId,
    event_type: "PAYMENT.AUTHORIZATION.CREATED",
    create_time: "2026-08-24T02:00:02.000Z",
    resource: {
      id: attempt.providerRef,
      status: "CREATED",
      custom_id: encodePayPalCorrelation({
        tenantId: runtimeTenant,
        paymentId: payment.id,
        paymentAttemptId: attempt.id,
        checkoutId: payment.checkoutId,
      }),
    },
  });
  const headers = {
    transmissionId: id("paypal-runtime-transmission"),
    transmissionTime: "2026-08-24T02:00:02.000Z",
    certUrl: "https://api-m.sandbox.paypal.com/v1/notifications/certs/CERT-A",
    authAlgorithm: "SHA256withRSA",
    transmissionSignature: "sandbox-signature",
  };
  await assert.rejects(
    runtime.ingestPayPalWebhook(payload, headers),
    PaymentProviderAdmissionError,
  );
  assert.equal(await prisma.commerceProviderEvent.count({ where: { providerEventId } }), 0);
  assert.equal(await prisma.commerceEvent.count({ where: { id: `paypal:${providerEventId}` } }), 0);
  assert.equal(await runtime.health.currentIfPresent(
    "NRDC-MOD-0032",
    runtimeTenant,
    "provider-event-ingestion",
  ), null);
  await qualifyWebhookCapability(
    runtime,
    runtimeTenant,
    "NRDC-MOD-0032",
    "NRDC-MOD-0032",
    "provider-event-ingestion",
  );
  assert.equal(await runtime.ingestPayPalWebhook(payload, headers), "FLAGGED_IMPOSSIBLE");
  await assert.rejects(
    runtime.ingestPayPalWebhook(payload, headers),
    PaymentProviderAdmissionError,
  );
  assert.equal((await runtime.health.currentIfPresent(
    "NRDC-MOD-0032",
    runtimeTenant,
    "provider-event-ingestion",
  )).state, "QUARANTINED");
  assert.equal(await runtime.health.currentIfPresent(
    "NRDC-MOD-0032",
    runtimeTenant,
    "commerce.payment-authorization",
  ), null);
  assert.equal(await runtime.health.currentIfPresent(
    "NRDC-MOD-0031",
    runtimeTenant,
    "provider-event-ingestion",
  ), null);
  assert.equal(await prisma.commerceEvent.count({
    where: { id: `paypal:${providerEventId}` },
  }), 0);
  const sourceEventId = `paypal:${providerEventId}:impossible-transition`;
  const codeRed = await prisma.platformOpsEvent.findUnique({ where: { sourceEventId } });
  assert.equal(codeRed.severity, "CODE_RED");
  assert.equal(codeRed.caseState, "OPEN");
  assert.equal(await prisma.platformOpsEvent.count({ where: { sourceEventId } }), 1);
  assert.equal((await db.getPayment(runtimeTenant, payment.id)).state, "CAPTURED");

  assert.equal(await prisma.platformOpsEvent.count({ where: { sourceEventId } }), 1);
  assert.equal((await db.getPayment(runtimeTenant, payment.id)).state, "CAPTURED");
});

test("provider-event correlation blocks cross-tenant records and event-ID collisions", async () => {
  const { payment, attempt } = await createStripeAttempt("tenant-boundary");
  const legitimate = stripeEvent({
    name: "tenant-authorized",
    payment,
    attempt,
    occurredAt: "2026-08-23T19:00:00.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  });
  await db.applyProviderPaymentEvent(legitimate);
  await assert.rejects(
    db.applyProviderPaymentEvent({
      ...legitimate,
      tenantId: tenantB,
      canonicalEvent: { ...legitimate.canonicalEvent, scope: { kind: "TENANT", tenantId: tenantB } },
    }),
    (error) => error instanceof PersistenceConflictError && error.code === "TENANT_SCOPE_MISMATCH",
  );
  assert.equal((await db.providerEvents(tenantB, attempt.id)).length, 0);
});

test("concurrent duplicate provider delivery applies once without duplicate economic state", async () => {
  const { payment, attempt } = await createStripeAttempt("concurrent-provider-event");
  const input = stripeEvent({
    name: "concurrent-authorized",
    payment,
    attempt,
    occurredAt: "2026-08-23T20:00:00.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
  });
  const dispositions = await Promise.all([
    db.applyProviderPaymentEvent(input),
    db.applyProviderPaymentEvent(input),
  ]);
  assert.deepEqual(dispositions.sort(), ["APPLIED", "DUPLICATE"]);
  assert.equal((await db.providerEvents(tenantA, attempt.id)).length, 1);
  assert.equal((await db.paymentAttempts(tenantA, payment.id))[0].state, "AUTHORIZED");
});

test("provider state, provider event, and canonical event roll back together on persistence failure", async () => {
  const { payment, attempt } = await createStripeAttempt("provider-rollback");
  const canonicalEventId = id("provider-rollback-conflict");
  assert.equal(await db.appendEvent(event(
    "provider-rollback-conflict",
    payment.id,
    50,
    "commerce.payment.existing",
    tenantA,
    "PAYMENT_ATTEMPT",
  )), true);
  const input = stripeEvent({
    name: "rollback-authorized",
    payment,
    attempt,
    occurredAt: "2026-08-23T21:00:00.000Z",
    targetAttemptState: "AUTHORIZED",
    targetPaymentState: "AUTHORIZED",
    canonicalEventId: "provider-rollback-conflict",
  });
  assert.equal(input.canonicalEvent.eventId, canonicalEventId);
  await assert.rejects(
    db.applyProviderPaymentEvent(input),
    (error) => error instanceof PersistenceConflictError && error.code === "IDEMPOTENCY_CONFLICT",
  );
  assert.equal((await db.providerEvents(tenantA, attempt.id)).length, 0);
  assert.equal((await db.paymentAttempts(tenantA, payment.id))[0].state, "ATTEMPTED");
  assert.equal((await prisma.commercePayment.findUnique({ where: { id: payment.id } })).state, "PENDING");
});

test("unknown authorization and capture states persist and reconcile after process restart", async () => {
  const payment = await db.createPayment({
    tenantId: tenantA,
    id: id("unknown-recovery-payment"),
    checkoutId: id("unknown-recovery-checkout"),
    state: "PENDING",
  });
  const attempt = await db.createPaymentAttempt({
    tenantId: tenantA,
    id: id("unknown-recovery-attempt"),
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "stripe",
    method: "card",
    origin: "INITIAL",
    state: "ATTEMPTED",
    idempotencyKey: id("unknown-recovery-authorize"),
    reconciliation: "PENDING",
    event: event(
      "unknown-recovery-started",
      payment.id,
      60,
      "commerce.payment.attempted",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  });
  assert.equal(await db.applyPaymentAttemptEvidence({
    tenantId: tenantA,
    provider: "stripe",
    paymentId: payment.id,
    attemptId: attempt.id,
    state: "UNKNOWN",
    paymentState: "UNKNOWN",
    reconciliation: "REQUIRED",
    canonicalEvent: event(
      "unknown-recovery-authorization-unknown",
      payment.id,
      61,
      "commerce.payment.unknown",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  }), "APPLIED");

  const restartClient = new PrismaClient();
  const restarted = new PrismaCommerceAdapter(restartClient);
  assert.equal((await restarted.paymentAttempts(tenantA, payment.id))[0].state, "UNKNOWN");
  assert.equal(await restarted.applyPaymentAttemptEvidence({
    tenantId: tenantA,
    provider: "stripe",
    paymentId: payment.id,
    attemptId: attempt.id,
    providerReference: id("unknown-recovery-intent"),
    state: "AUTHORIZED",
    paymentState: "AUTHORIZED",
    reconciliation: "FINAL",
    canonicalEvent: event(
      "unknown-recovery-authorized",
      payment.id,
      62,
      "commerce.payment.authorized",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  }), "APPLIED");
  assert.equal(await restarted.applyPaymentAttemptEvidence({
    tenantId: tenantA,
    provider: "stripe",
    paymentId: payment.id,
    attemptId: attempt.id,
    providerReference: id("unknown-recovery-intent"),
    state: "CAPTURE_REQUESTED",
    reconciliation: "PENDING",
    canonicalEvent: event(
      "unknown-recovery-capture-requested",
      payment.id,
      63,
      "commerce.payment.capture_requested",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  }), "APPLIED");
  assert.equal(await restarted.applyPaymentAttemptEvidence({
    tenantId: tenantA,
    provider: "stripe",
    paymentId: payment.id,
    attemptId: attempt.id,
    providerReference: id("unknown-recovery-intent"),
    state: "UNKNOWN",
    paymentState: "UNKNOWN",
    reconciliation: "REQUIRED",
    canonicalEvent: event(
      "unknown-recovery-capture-unknown",
      payment.id,
      64,
      "commerce.payment.unknown",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  }), "APPLIED");
  assert.equal(await restarted.applyPaymentAttemptEvidence({
    tenantId: tenantA,
    provider: "stripe",
    paymentId: payment.id,
    attemptId: attempt.id,
    providerReference: id("unknown-recovery-intent"),
    state: "CAPTURED",
    paymentState: "CAPTURED",
    reconciliation: "FINAL",
    canonicalEvent: event(
      "unknown-recovery-captured",
      payment.id,
      65,
      "commerce.payment.captured",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  }), "APPLIED");
  assert.equal((await restarted.paymentAttempts(tenantA, payment.id))[0].state, "CAPTURED");
  assert.equal((await prisma.commercePayment.findUnique({ where: { id: payment.id } })).state, "CAPTURED");
  assert.equal(await prisma.commercePayment.count({
    where: { tenantId: tenantA, checkoutId: payment.checkoutId },
  }), 1);
  await restartClient.$disconnect();
});

test("concurrent identical payment-attempt creation persists exactly one attempt", async () => {
  const payment = await db.createPayment({
    tenantId: tenantA,
    id: id("concurrent-attempt-payment"),
    checkoutId: id("concurrent-attempt-checkout"),
    state: "PENDING",
  });
  const input = {
    tenantId: tenantA,
    id: id("concurrent-attempt"),
    paymentId: payment.id,
    checkoutId: payment.checkoutId,
    sequence: 1,
    provider: "stripe",
    method: "card",
    origin: "INITIAL",
    state: "ATTEMPTED",
    idempotencyKey: id("concurrent-attempt-key"),
    reconciliation: "PENDING",
    event: event(
      "concurrent-attempt-event",
      payment.id,
      70,
      "commerce.payment.attempted",
      tenantA,
      "PAYMENT_ATTEMPT",
    ),
  };
  const attempts = await Promise.all([
    db.createPaymentAttempt(input),
    db.createPaymentAttempt(input),
  ]);
  assert.equal(attempts[0].id, attempts[1].id);
  assert.equal((await db.paymentAttempts(tenantA, payment.id)).length, 1);
  assert.equal(await prisma.commercePayment.count({
    where: { tenantId: tenantA, checkoutId: payment.checkoutId },
  }), 1);
});
