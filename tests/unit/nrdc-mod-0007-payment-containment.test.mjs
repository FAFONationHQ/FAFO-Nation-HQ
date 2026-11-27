import assert from "node:assert/strict";
import { test } from "vitest";

import { defineControlPlaneAuthoritySubject } from "../../lib/foundation/control-plane-authorization.ts";
import {
  PaymentOrchestrationService,
  PaymentProviderRegistry,
} from "../../lib/foundation/commerce/payment-runtime.ts";
import { stripeModuleManifest } from "../../lib/integrations/stripe/module.ts";

const input = {
  tenantId: "tenant-a",
  paymentId: "payment-1",
  attemptId: "attempt-1",
  provider: "stripe",
  occurredAt: "2026-09-12T09:10:00.000Z",
};

const registration = {
  manifest: stripeModuleManifest,
  adapter: { provider: "stripe" },
};

test("payment containment carries only exact tenant/provider/capability service authority", async () => {
  const calls = [];
  const health = {
    currentIfPresent: async (...args) => {
      calls.push(["currentIfPresent", ...args]);
      return {
        moduleId: "stripe-payments",
        canonicalModuleId: "NRDC-MOD-0031",
        capabilityId: "commerce.payment-authorization",
        tenantId: "tenant-a",
        state: "FAILED",
        operationalState: "ENABLED",
        initiatedBy: "SYSTEM",
        changedAt: "2026-09-12T09:00:00.000Z",
        version: 4,
      };
    },
    transition: async (next, authorization) => {
      calls.push(["transition", next, authorization]);
      return next;
    },
  };
  const ops = { ingest: async (event) => calls.push(["ops", event]) };
  const service = new PaymentOrchestrationService(
    new PaymentProviderRegistry([registration]),
    {},
    health,
    ops,
    (target) => defineControlPlaneAuthoritySubject({
      subjectId: "service:commerce-payment-orchestration-containment",
      actorKind: "SERVICE",
      grants: [{ action: "quarantine", actorKind: "SERVICE", scope: "TENANT", ...target }],
    }),
  );
  await service.contain(
    registration,
    input,
    "IMPOSSIBLE_PAYMENT_STATE",
    "commerce.payment-authorization",
  );
  assert.deepEqual(calls[0], [
    "currentIfPresent", "stripe-payments", "tenant-a", "commerce.payment-authorization",
  ]);
  const [, next, authorization] = calls.find(([kind]) => kind === "transition");
  assert.equal(next.canonicalModuleId, "NRDC-MOD-0031");
  assert.equal(next.capabilityId, "commerce.payment-authorization");
  assert.deepEqual(authorization.authority.grants, [{
    action: "quarantine",
    actorKind: "SERVICE",
    scope: "TENANT",
    tenantId: "tenant-a",
    canonicalModuleId: "NRDC-MOD-0031",
    capabilityId: "commerce.payment-authorization",
  }]);
  assert.equal(calls.filter(([kind]) => kind === "transition").length, 1);
  assert.equal(calls.filter(([kind]) => kind === "ops").length, 1);
});

test("missing provider health creates no row and performs no protected transition", async () => {
  let transitions = 0;
  const service = new PaymentOrchestrationService(
    new PaymentProviderRegistry([registration]),
    {},
    { currentIfPresent: async () => null, transition: async () => { transitions += 1; } },
    { ingest: async () => null },
    () => { throw new Error("authority must not be requested without current state"); },
  );
  await service.contain(
    registration,
    input,
    "IMPOSSIBLE_PAYMENT_STATE",
    "commerce.payment-authorization",
  );
  assert.equal(transitions, 0);
});
