import assert from "node:assert/strict";
import { test } from "vitest";

import {
  createLogicalPayment,
  createPaymentAttempt,
  createCheckoutFunnelEvent,
  transitionPaymentAttempt,
} from "../../lib/foundation/commerce/index.ts";
import {
  defineModuleConfiguration,
  moduleConfigurationKey,
} from "../../lib/foundation/configuration.ts";
import { createPlatformEvent } from "../../lib/foundation/events.ts";
import {
  ModuleCompositionError,
  defineModuleManifest,
  transitionModuleHealth,
} from "../../lib/foundation/modules.ts";
import { tenantScope } from "../../lib/foundation/scope.ts";

test("module manifest validates stable identity, compatibility, and dependency metadata", () => {
  const manifest = defineModuleManifest({
    schemaVersion: 1,
    id: "commerce-payments",
    version: "1.0.0",
    lifecycle: "SUPPORTED",
    scope: "TENANT",
    owner: {
      organization: "NRDC",
      package: "@nrdc/commerce-payments",
      source: "packages/commerce-payments",
    },
    justificationRef: "decision://commerce/payment-attempts",
    capabilities: ["commerce.payment-attempts"],
    dependencies: {
      required: ["commerce-checkout"],
      optional: ["ops-alerts"],
      incompatible: ["legacy-payments"],
      supersedes: ["payments-v0"],
    },
    compatibility: { platform: ">=1.0.0 <2.0.0" },
    requirements: {
      configuration: ["payment-provider-reference"],
      migrations: ["commerce-payment-attempts-v1"],
    },
    deployment: { migrationIds: ["commerce-payment-attempts-v1"] },
    supportTier: "PREMIUM",
    securityCharacteristics: ["NO_RAW_PAYMENT_CREDENTIALS"],
  });

  assert.equal(manifest.id, "commerce-payments");
  assert.equal(manifest.dependencies.required[0], "commerce-checkout");
  assert.throws(
    () => defineModuleManifest({
      ...manifest,
      dependencies: {
        required: ["commerce-checkout"],
        incompatible: ["commerce-checkout"],
      },
    }),
    ModuleCompositionError,
  );
});

test("module configuration identity includes tenant and environment without storing secrets", () => {
  const left = defineModuleConfiguration({
    id: "config-a",
    moduleId: "commerce-payments",
    scope: tenantScope("tenant-a"),
    environment: "preview",
    enabled: true,
    version: 1,
    values: { recommendedMethod: "card" },
    secretReferences: { providerKey: "vault://tenant-a/stripe" },
    updatedAt: "2026-08-23T00:00:00.000Z",
  });
  const right = { ...left, id: "config-b", scope: tenantScope("tenant-b") };

  assert.notEqual(moduleConfigurationKey(left), moduleConfigurationKey(right));
  assert.equal(JSON.stringify(left).includes("sk_live"), false);
  assert.throws(() => defineModuleConfiguration({
    ...left,
    id: "config-secret",
    values: { providerSecret: "must-not-be-stored" },
  }));
});

test("canonical events minimize metadata and retain module, tenant, correlation, and severity", () => {
  const event = createPlatformEvent({
    eventId: "event-1",
    eventType: "commerce.checkout.technical_failure",
    eventVersion: 1,
    occurredAt: "2026-08-23T00:00:00.000Z",
    sourceModule: "commerce-checkout",
    scope: tenantScope("tenant-a"),
    resource: { type: "CHECKOUT", id: "checkout-1" },
    correlationId: "correlation-1",
    severity: "RED_FLAG",
    classification: "OPERATIONAL",
    metadata: {
      provider: "fake-payment",
      durationMs: 800,
      cardToken: "must-not-survive",
      nested: { private: true },
    },
    provenance: { kind: "SYSTEM" },
  });

  assert.deepEqual(event.metadata, { provider: "fake-payment", durationMs: 800 });
  assert.equal(event.scope.tenantId, "tenant-a");
  assert.equal(event.severity, "RED_FLAG");
});

test("module restoration requires validation while containment remains module scoped", () => {
  const contained = {
    moduleId: "paypal",
    tenantId: "tenant-a",
    state: "CONTAINED",
    reasonCode: "PROVIDER_UNAVAILABLE",
    initiatedBy: "SYSTEM",
    changedAt: "2026-08-23T00:00:00.000Z",
  };
  assert.throws(
    () => transitionModuleHealth(contained, { ...contained, state: "ACTIVE" }),
    ModuleCompositionError,
  );
  const restored = transitionModuleHealth(contained, {
    ...contained,
    state: "ACTIVE",
    recoveryValidation: {
      outcome: "PASSED",
      validatedAt: "2026-08-23T00:05:00.000Z",
      validatorRef: "health-check-1",
    },
  });
  assert.equal(restored.state, "ACTIVE");
  assert.equal(contained.state, "CONTAINED");
});

test("method switching creates a new attempt under one provider-neutral logical payment", () => {
  const payment = createLogicalPayment({ id: "payment-1", checkoutId: "checkout-1" });
  const first = createPaymentAttempt({
    id: "attempt-1",
    payment,
    sequence: 1,
    provider: "provider-a",
    method: "card",
    origin: "INITIAL",
    idempotencyKey: "attempt-key-1",
  });
  const switched = createPaymentAttempt({
    id: "attempt-2",
    payment,
    sequence: 2,
    provider: "provider-b",
    method: "paypal",
    origin: "METHOD_SWITCH",
    previousAttemptId: first.id,
    idempotencyKey: "attempt-key-2",
  });

  assert.equal(first.paymentId, switched.paymentId);
  assert.equal(first.checkoutId, switched.checkoutId);
  assert.equal(transitionPaymentAttempt(first, "ATTEMPTED").state, "ATTEMPTED");
  assert.equal(transitionPaymentAttempt(transitionPaymentAttempt(first, "ATTEMPTED"), "UNKNOWN").state, "UNKNOWN");
});

test("checkout observability distinguishes technical failure from abandonment", () => {
  const event = createCheckoutFunnelEvent({
    eventId: "event-checkout-1",
    action: "ATTEMPT_FAILED",
    outcome: "TECHNICAL_FAILURE",
    occurredAt: "2026-08-23T00:00:00.000Z",
    scope: tenantScope("tenant-a"),
    checkoutId: "checkout-1",
    correlationId: "correlation-1",
    provider: "provider-a",
    method: "card",
    durationMs: 1200,
  });

  assert.equal(event.metadata.outcome, "TECHNICAL_FAILURE");
  assert.equal(event.severity, "RED_FLAG");
});
