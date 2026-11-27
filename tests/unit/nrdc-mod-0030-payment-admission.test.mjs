import assert from "node:assert/strict";
import { test } from "vitest";

import {
  controlPlaneCanonicalRegistry,
  paymentOrchestrationManifest,
} from "../../lib/foundation/fafo-composition.ts";
import { MODULE_HEALTH_STATES, canonicalModuleId } from "../../lib/foundation/modules.ts";
import {
  PAYMENT_ORCHESTRATION_CAPABILITIES,
  paymentCapabilityIsAdmitted,
} from "../../lib/foundation/payment-admission.ts";

const NOW = new Date("2026-09-12T08:05:00.000Z");

const admission = (overrides = {}) => ({
  tenantId: "tenant-a",
  capability: "commerce.payment-authorization",
  manifest: paymentOrchestrationManifest,
  operational: {
    moduleId: "NRDC-MOD-0030",
    tenantId: "tenant-a",
    state: "ENABLED",
    registered: true,
    configured: true,
  },
  health: {
    moduleId: "NRDC-MOD-0030",
    tenantId: "tenant-a",
    capability: "commerce.payment-authorization",
    state: "HEALTHY",
    evidenceRef: "health://mod-0030/tenant-a/authorization/7",
    observedAt: "2026-09-12T08:00:00.000Z",
    freshUntil: "2026-09-12T08:10:00.000Z",
  },
  requiredDependenciesHealthy: true,
  authorized: true,
  ...overrides,
});

test("canonical MOD-0030 manifest is tenant-scoped and provider-neutral", () => {
  assert.equal(paymentOrchestrationManifest.id, "NRDC-MOD-0030");
  assert.deepEqual(paymentOrchestrationManifest.aliases, ["payments"]);
  assert.equal(paymentOrchestrationManifest.scope, "TENANT");
  assert.equal(paymentOrchestrationManifest.implementation.type, "SERVICE");
  assert.equal(paymentOrchestrationManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.deepEqual(paymentOrchestrationManifest.capabilities, PAYMENT_ORCHESTRATION_CAPABILITIES);
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "payments"), "NRDC-MOD-0030");
});

test("required, operational, and optional dependencies remain distinct", () => {
  const classes = Object.fromEntries(paymentOrchestrationManifest.dependencies.map(
    ({ moduleId, classification }) => [moduleId, classification],
  ));
  assert.deepEqual(classes, {
    "NRDC-MOD-0006": "REQUIRED",
    "NRDC-MOD-0029": "REQUIRED",
    "NRDC-MOD-0003": "REQUIRED",
    "NRDC-MOD-0004": "OPERATIONAL",
    "NRDC-MOD-0005": "OPERATIONAL",
    "NRDC-MOD-0031": "OPTIONAL",
    "NRDC-MOD-0032": "OPTIONAL",
  });
});

test("each exact healthy MOD-0030 capability admits independently", () => {
  for (const capability of PAYMENT_ORCHESTRATION_CAPABILITIES) {
    const input = admission({
      capability,
      health: { ...admission().health, capability },
    });
    assert.equal(paymentCapabilityIsAdmitted(input, NOW), true, capability);
  }
});

test("missing, unknown, and every nonhealthy canonical state deny", () => {
  assert.equal(paymentCapabilityIsAdmitted(admission({ health: undefined }), NOW), false);
  for (const state of MODULE_HEALTH_STATES.filter((value) => value !== "HEALTHY")) {
    const input = admission({ health: { ...admission().health, state } });
    assert.equal(paymentCapabilityIsAdmitted(input, NOW), false, state);
  }
});

test("disabled, unregistered, unconfigured, dependency, and authority failures deny", () => {
  for (const operational of [
    { ...admission().operational, state: "DISABLED" },
    { ...admission().operational, registered: false },
    { ...admission().operational, configured: false },
  ]) assert.equal(paymentCapabilityIsAdmitted(admission({ operational }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({ requiredDependenciesHealthy: false }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({ authorized: false }), NOW), false);
});

test("wrong tenant, module, capability, and stale or invalid evidence deny", () => {
  assert.equal(paymentCapabilityIsAdmitted(admission({ tenantId: "tenant-b" }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({
    operational: { ...admission().operational, moduleId: "NRDC-MOD-0031" },
    health: { ...admission().health, moduleId: "NRDC-MOD-0031" },
  }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({
    health: { ...admission().health, capability: "commerce.payment-capture" },
  }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({
    health: { ...admission().health, freshUntil: "2026-09-12T08:05:00.000Z" },
  }), NOW), false);
  assert.equal(paymentCapabilityIsAdmitted(admission({
    health: { ...admission().health, freshUntil: "not-a-date" },
  }), NOW), false);
});

test("configuration and registration cannot substitute for canonical health", () => {
  const configured = admission({ health: undefined });
  assert.equal(configured.operational.configured, true);
  assert.equal(configured.operational.registered, true);
  assert.equal(paymentCapabilityIsAdmitted(configured, NOW), false);
});

test("provider health cannot establish MOD-0030 admission", () => {
  for (const providerModuleId of ["NRDC-MOD-0031", "NRDC-MOD-0032"]) {
    const input = admission({ health: { ...admission().health, moduleId: providerModuleId } });
    assert.equal(paymentCapabilityIsAdmitted(input, NOW), false, providerModuleId);
  }
});

test("pure evaluation does not mutate the admission input", () => {
  const input = admission();
  const before = structuredClone(input);
  assert.equal(paymentCapabilityIsAdmitted(input, NOW), true);
  assert.deepEqual(input, before);
});
