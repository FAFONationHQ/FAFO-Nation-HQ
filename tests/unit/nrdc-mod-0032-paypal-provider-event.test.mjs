import assert from "node:assert/strict";
import { test } from "vitest";

import { paypalProviderManifest } from "../../lib/foundation/fafo-composition.ts";
import {
  PAYPAL_PROVIDER_EVENT_CAPABILITY,
  encodePayPalCorrelation,
  normalizePayPalWebhook,
  paypalCanonicalEvent,
  paypalCapabilityIsAdmittedFromDurable,
} from "../../lib/integrations/paypal/index.ts";

const TENANT = "tenant-a";
const capability = PAYPAL_PROVIDER_EVENT_CAPABILITY;
const durable = (overrides = {}) => {
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  return {
    moduleId: "NRDC-MOD-0032",
    canonicalModuleId: "NRDC-MOD-0032",
    capabilityId: capability,
    tenantId: TENANT,
    state: "HEALTHY",
    operationalState: "ENABLED",
    initiatedBy: "SYSTEM",
    changedAt: observedAt,
    version: 1,
    evidence: {
      evidenceRef: "health://paypal/provider-event-ingestion",
      observedAt,
      freshUntil: new Date(Date.now() + 60_000).toISOString(),
      implementationRef: "test://NRDC-MOD-0032/provider-event-ingestion",
      requiredDependenciesHealthy: true,
      dependencyAssessmentRef: "test://NRDC-MOD-0032/dependencies",
      dependenciesAssessedAt: observedAt,
      decisionServiceRef: "service:test",
    },
    ...overrides,
  };
};

test("PayPal canonical provider events identify NRDC-MOD-0032 without changing correlation", () => {
  const correlation = { tenantId: TENANT, paymentId: "payment-a", paymentAttemptId: "attempt-a", checkoutId: "checkout-a" };
  const normalized = normalizePayPalWebhook({
    id: "event-a",
    event_type: "PAYMENT.AUTHORIZATION.CREATED",
    create_time: "2026-09-12T12:00:00.000Z",
    resource: { id: "authorization-a", custom_id: encodePayPalCorrelation(correlation) },
  });
  const event = paypalCanonicalEvent(normalized);
  assert.equal(event.sourceModule, paypalProviderManifest.id);
  assert.equal(event.scope.tenantId, TENANT);
  assert.equal(event.resource.id, correlation.paymentAttemptId);
  assert.equal(event.payload.providerObjectId, "authorization-a");
});

test("exact fresh provider-event capability admits through one non-creating read", async () => {
  const reads = [];
  assert.equal(await paypalCapabilityIsAdmittedFromDurable({
    async currentIfPresent(moduleId, tenantId, capabilityId) {
      reads.push({ moduleId, tenantId, capabilityId });
      return durable();
    },
  }, TENANT, capability, { registered: true, configured: true }), true);
  assert.deepEqual(reads, [{ moduleId: "NRDC-MOD-0032", tenantId: TENANT, capabilityId: capability }]);
});

test("missing, sibling, cross-tenant, and cross-module evidence cannot admit event ingestion", async () => {
  const denied = [
    null,
    durable({ capabilityId: "commerce.payment-authorization" }),
    durable({ tenantId: "tenant-b" }),
    durable({ moduleId: "NRDC-MOD-0031", canonicalModuleId: "NRDC-MOD-0031" }),
    durable({ state: "DEGRADED" }),
    durable({ evidence: { ...durable().evidence, requiredDependenciesHealthy: false } }),
  ];
  for (const evidence of denied) {
    let reads = 0;
    assert.equal(await paypalCapabilityIsAdmittedFromDurable({
      currentIfPresent: async () => { reads += 1; return evidence; },
    }, TENANT, capability, { registered: true, configured: true }), false);
    assert.equal(reads, 1);
  }
});
