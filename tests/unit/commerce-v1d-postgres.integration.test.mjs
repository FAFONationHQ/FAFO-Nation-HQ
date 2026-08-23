import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import { PrismaCommerceAdapter } from "../../lib/commerce-prisma-adapter.ts";
import { projectCustomerStatus } from "../../lib/foundation/commerce/core.ts";
import { PersistenceConflictError } from "../../lib/foundation/commerce/persistence.ts";

const prisma = new PrismaClient();
const db = new PrismaCommerceAdapter(prisma);
const expectedDatabase = process.env.COMMERCE_TEST_DATABASE
  ?? "fafo_foundation_commerce_v1d_test";
const expectedDatabaseUser = process.env.COMMERCE_TEST_DATABASE_USER ?? "fafo_v1d_test";
const prefix = `v1d-postgres-${process.pid}`;
const id = (name) => `${prefix}-${name}`;
const tenantA = id("tenant-a");
const tenantB = id("tenant-b");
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
  await prisma.platformModuleConfiguration.deleteMany({ where: { id: { startsWith: prefix } } });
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

test("logical payment persists multiple provider-neutral attempts without duplicate purchase", async () => {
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
    provider: "provider-a",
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
    provider: "provider-b",
    method: "paypal",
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
    ["provider-a", "card"],
    ["provider-b", "paypal"],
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
