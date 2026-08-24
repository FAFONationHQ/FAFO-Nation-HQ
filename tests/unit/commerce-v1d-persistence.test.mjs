import assert from "node:assert/strict";
import { test } from "vitest";

import {
  CommerceApplicationService,
  InMemoryCommerceRepository,
  PersistenceConflictError,
} from "../../lib/foundation/commerce/index.ts";

const tenantId = "tenant-a";
const cart = (version = 1, tenant = tenantId) => ({
  tenantId: tenant,
  id: "cart-1",
  version,
  snapshot: { owner: "guest", priceMinor: 2500, currency: "CAD" },
});
const event = (name, transactionId, sequence = 1, tenant = tenantId) => ({
  eventId: name,
  eventType: "commerce.order.submitted",
  eventVersion: 1,
  occurredAt: "2026-08-23T00:00:00.000Z",
  sourceModule: "commerce-orders",
  scope: { kind: "TENANT", tenantId: tenant },
  resource: { type: "ORDER", id: transactionId },
  correlationId: "correlation-1",
  severity: "GENERAL",
  classification: "DOMAIN",
  metadata: {},
  provenance: { kind: "SYSTEM" },
  transactionId,
  sequence,
});

test("persistent cart contract rejects stale writers, restarts, and cross-tenant reads", () => {
  const store = new InMemoryCommerceRepository();
  const initial = store.saveCart(cart());
  const updated = store.saveCart(
    { ...initial, snapshot: { ...initial.snapshot, quantity: 2 } },
    initial.version,
  );
  assert.equal(updated.version, 2);
  assert.throws(
    () => store.saveCart(cart(), 1),
    (error) => error instanceof PersistenceConflictError && error.code === "STALE_VERSION",
  );
  assert.equal(store.getCart("tenant-b", "cart-1"), null);

  const restarted = new InMemoryCommerceRepository();
  for (const [key, value] of store.carts) restarted.carts.set(key, value);
  assert.deepEqual(restarted.getCart(tenantId, "cart-1"), updated);
});

test("persistent idempotency is tenant scoped and rejects conflicting reuse after restart", () => {
  const store = new InMemoryCommerceRepository();
  const first = store.claimIdempotency({
    tenantId,
    key: "capture-1",
    operation: "PAYMENT_CAPTURE",
    fingerprint: "order-1",
    state: "COMPLETED",
    result: { payment: "CAPTURED" },
  });
  assert.equal(store.claimIdempotency({ ...first }).result.payment, "CAPTURED");
  assert.throws(
    () => store.claimIdempotency({ ...first, fingerprint: "order-2" }),
    PersistenceConflictError,
  );
  assert.equal(store.claimIdempotency({ ...first, tenantId: "tenant-b" }).tenantId, "tenant-b");
});

test("atomic application order write rolls back transaction, event, and idempotency on failure", () => {
  const store = new InMemoryCommerceRepository();
  const service = new CommerceApplicationService(store);
  assert.throws(() => store.transaction(() => {
    service.saveOrderAtomically(
      {
        tenantId,
        id: "order-1",
        version: 1,
        snapshot: { title: "Original", configuration: "build-v1" },
      },
      event("event-1", "order-1"),
      {
        tenantId,
        key: "order-key",
        operation: "ORDER_CREATE",
        fingerprint: "cart-1",
        state: "COMPLETED",
      },
    );
    throw new Error("injected write failure");
  }));
  assert.equal(store.getTransaction(tenantId, "order-1"), null);
  assert.deepEqual(store.events(tenantId, "order-1"), []);
  assert.equal(store.claimIdempotency({
    tenantId,
    key: "order-key",
    operation: "ORDER_CREATE",
    fingerprint: "cart-1",
    state: "COMPLETED",
  }).state, "COMPLETED");
});

test("atomic order writes reject mixed tenant scope before persistence", () => {
  const store = new InMemoryCommerceRepository();
  const service = new CommerceApplicationService(store);
  assert.throws(
    () => service.saveOrderAtomically(
      { tenantId, id: "order-1", version: 1, snapshot: {} },
      event("event-1", "order-1", 1, "tenant-b"),
      {
        tenantId,
        key: "order-key",
        operation: "ORDER_CREATE",
        fingerprint: "cart-1",
        state: "COMPLETED",
      },
    ),
    (error) => error instanceof PersistenceConflictError
      && error.code === "TENANT_SCOPE_MISMATCH",
  );
});

test("durable events, manual review, and immutable order snapshots reconstruct after restart", () => {
  const store = new InMemoryCommerceRepository();
  store.saveTransaction({
    tenantId,
    id: "order-1",
    version: 1,
    snapshot: {
      title: "Original tee",
      priceMinor: 2500,
      configuration: { reference: "build-v1", summary: "approved" },
      payment: "CAPTURED",
      production: "IN_PRODUCTION",
    },
  });
  store.appendEvent(event("event-1", "order-1"));
  store.saveReview({
    tenantId,
    id: "review-1",
    transactionId: "order-1",
    reason: "provider outcome unknown",
    status: "OPEN",
    operatorActionRequired: true,
  });

  const restarted = new InMemoryCommerceRepository();
  for (const [key, value] of store.transactions) restarted.transactions.set(key, value);
  for (const [key, value] of store.audit) restarted.audit.set(key, value);
  for (const [key, value] of store.review) restarted.review.set(key, value);
  assert.equal(restarted.getTransaction(tenantId, "order-1").snapshot.title, "Original tee");
  assert.equal(restarted.events(tenantId, "order-1")[0].eventType, "commerce.order.submitted");
  assert.equal(restarted.reviews(tenantId, "order-1")[0].operatorActionRequired, true);
});
