import assert from "node:assert/strict";
import { test } from "vitest";

import {
  CONTROL_PLANE_AUTHORIZATION_DENIALS,
  CONTROL_PLANE_PROTECTED_ACTIONS,
  authorizeControlPlaneAction,
  defineControlPlaneAuthoritySubject,
} from "../../lib/foundation/control-plane-authorization.ts";
import {
  controlPlaneAuthorizationManifest,
  controlPlaneCanonicalRegistry,
} from "../../lib/foundation/fafo-composition.ts";
import { canonicalModuleId } from "../../lib/foundation/modules.ts";

const grant = (overrides = {}) => ({
  action: "quarantine",
  actorKind: "HUMAN",
  scope: "TENANT",
  tenantId: "tenant-a",
  canonicalModuleId: "NRDC-MOD-0030",
  capabilityId: "payments.checkout",
  ...overrides,
});

const request = (overrides = {}) => ({
  action: "quarantine",
  actorKind: "HUMAN",
  scope: "TENANT",
  tenantId: "tenant-a",
  canonicalModuleId: "NRDC-MOD-0030",
  capabilityId: "payments.checkout",
  ...overrides,
});

const subject = (overrides = {}) => defineControlPlaneAuthoritySubject({
  subjectId: "human:operator-1",
  actorKind: "HUMAN",
  grants: [grant()],
  ...overrides,
});

const reason = (authority, target, policy) =>
  authorizeControlPlaneAction(authority, target, policy).reason;

test("canonical MOD-0007 manifest registers the pure provider-neutral policy", () => {
  assert.equal(controlPlaneAuthorizationManifest.id, "NRDC-MOD-0007");
  assert.deepEqual(controlPlaneAuthorizationManifest.capabilities, ["control-plane.authorization"]);
  assert.equal(controlPlaneAuthorizationManifest.implementation.type, "POLICY");
  assert.equal(controlPlaneAuthorizationManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.equal(controlPlaneAuthorizationManifest.healthContract.applicability, "NOT_APPLICABLE");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "control-plane-authorization"), "NRDC-MOD-0007");
});

test("all seven protected actions are distinct and denial taxonomy is complete", () => {
  assert.deepEqual(CONTROL_PLANE_PROTECTED_ACTIONS, [
    "enable", "disable", "transition", "quarantine", "recovery.initiate", "requalify", "reenter",
  ]);
  assert.equal(new Set(CONTROL_PLANE_PROTECTED_ACTIONS).size, 7);
  assert.deepEqual(CONTROL_PLANE_AUTHORIZATION_DENIALS, [
    "MISSING_AUTHORITY", "MALFORMED_REQUEST", "UNKNOWN_ACTION", "ACTOR_KIND_MISMATCH",
    "ACTION_NOT_GRANTED", "TENANT_MISMATCH", "SCOPE_MISMATCH", "MODULE_MISMATCH",
    "CAPABILITY_MISMATCH", "POLICY_UNAVAILABLE",
  ]);
});

test("exact grant allows only the exact request without mutating inputs", () => {
  const authority = subject();
  const target = request();
  const before = structuredClone({ authority, target });
  assert.deepEqual(authorizeControlPlaneAction(authority, target), { allowed: true });
  assert.deepEqual({ authority, target }, before);
  assert.equal(Object.isFrozen(authority), true);
  assert.equal(Object.isFrozen(authority.grants), true);
  assert.equal(Object.isFrozen(authority.grants[0]), true);
});

test("evaluator fails closed with every canonical denial meaning", () => {
  const authority = subject();
  assert.equal(reason(null, request()), "MISSING_AUTHORITY");
  assert.equal(reason(authority, { action: "quarantine" }), "MALFORMED_REQUEST");
  assert.equal(reason(authority, request({ action: "system.administer" })), "UNKNOWN_ACTION");
  assert.equal(reason(authority, request({ actorKind: "SERVICE" })), "ACTOR_KIND_MISMATCH");
  assert.equal(reason(authority, request({ action: "disable" })), "ACTION_NOT_GRANTED");
  assert.equal(reason(authority, request({ tenantId: "tenant-b" })), "TENANT_MISMATCH");
  assert.equal(reason(authority, request({ scope: "GLOBAL", tenantId: undefined })), "SCOPE_MISMATCH");
  assert.equal(reason(authority, request({ canonicalModuleId: "NRDC-MOD-0031" })), "MODULE_MISMATCH");
  assert.equal(reason(authority, request({ capabilityId: "payments.refund" })), "CAPABILITY_MISMATCH");
  assert.equal(reason(authority, request(), { available: false }), "POLICY_UNAVAILABLE");
});

test("quarantine authority grants no recovery or other protected action", () => {
  const authority = subject();
  for (const action of CONTROL_PLANE_PROTECTED_ACTIONS.filter((value) => value !== "quarantine")) {
    assert.equal(reason(authority, request({ action })), "ACTION_NOT_GRANTED", action);
  }
});

test("tenant, module, and capability authority cannot cross target boundaries", () => {
  const authority = subject();
  assert.equal(reason(authority, request({ tenantId: "tenant-b" })), "TENANT_MISMATCH");
  assert.equal(reason(authority, request({ canonicalModuleId: "NRDC-MOD-0032" })), "MODULE_MISMATCH");
  assert.equal(reason(authority, request({ capabilityId: "payments.capture" })), "CAPABILITY_MISMATCH");
});

test("HUMAN and SERVICE subjects are independent explicit authorities", () => {
  const human = subject();
  const service = subject({
    subjectId: "service:health-containment",
    actorKind: "SERVICE",
    grants: [grant({ actorKind: "SERVICE" })],
  });
  assert.deepEqual(authorizeControlPlaneAction(human, request()), { allowed: true });
  assert.deepEqual(authorizeControlPlaneAction(service, request({ actorKind: "SERVICE" })), { allowed: true });
  assert.equal(reason(service, request()), "ACTOR_KIND_MISMATCH");
  assert.equal(reason(human, request({ actorKind: "SERVICE" })), "ACTOR_KIND_MISMATCH");
});

test("generic administrator-shaped data and absent role inheritance never authorize", () => {
  const genericAdministrator = {
    subjectId: "operator-1",
    actorKind: "SERVICE",
    roles: ["OWNER_OPERATOR"],
    permissions: ["system.administer"],
  };
  assert.equal(reason(genericAdministrator, request({ actorKind: "SERVICE" })), "MISSING_AUTHORITY");
  assert.equal(reason(undefined, request()), "MISSING_AUTHORITY");
});

test("wildcard action or target authority is rejected rather than expanded", () => {
  assert.throws(() => defineControlPlaneAuthoritySubject({
    subjectId: "service:wildcard",
    actorKind: "SERVICE",
    grants: [{ ...grant({ actorKind: "SERVICE" }), action: "*" }],
  }), /grant is invalid/);
  assert.throws(() => defineControlPlaneAuthoritySubject({
    subjectId: "service:wildcard",
    actorKind: "SERVICE",
    grants: [{ ...grant({ actorKind: "SERVICE" }), capabilityId: "*" }],
  }), /grant is invalid/);
});
