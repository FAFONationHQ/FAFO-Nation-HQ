import assert from "node:assert/strict";
import { test } from "vitest";

import { controlPlaneCanonicalRegistry, memberIdentityManifest } from "../../lib/foundation/fafo-composition.ts";
import { canonicalMemberId, memberAuthority, validateMemberProvisioning } from "../../lib/domain/member.ts";

test("User.id is the exact canonical memberId and provisioning is explicit HUMAN authority", () => {
  assert.equal(canonicalMemberId("member.Mixed-1"), "member.Mixed-1");
  for (const value of ["", " member", "member "]) assert.throws(() => canonicalMemberId(value));
  assert.deepEqual(validateMemberProvisioning({ memberId: "member-1", actorKind: "HUMAN", email: " member@example.test ", status: "ACTIVE", provisioningReference: " provision://qualified/1 " }), {
    memberId: "member-1", actorKind: "HUMAN", email: "member@example.test", status: "ACTIVE", provisioningReference: "provision://qualified/1",
  });
  assert.throws(() => validateMemberProvisioning({ memberId: "member-2", actorKind: "SERVICE", email: "service@example.test", status: "ACTIVE", provisioningReference: "provider://subject" }));
  assert.throws(() => validateMemberProvisioning({ memberId: "member-2", actorKind: "HUMAN", email: "member@example.test", status: "ACTIVE", provisioningReference: " " }));
});

test("Member authority fails closed and ignores role, email, callsign, and downstream claims", () => {
  assert.deepEqual(memberAuthority({ id: "member-1", status: "ACTIVE", role: "OWNER_OPERATOR", email: "x", callsign: "owner", permissions: ["system.administer"], tenantId: "tenant-a", galleryAccess: true }), { satisfied: true, memberId: "member-1" });
  assert.deepEqual(memberAuthority({ id: "member-1", status: "SUSPENDED", role: "OWNER_OPERATOR" }), { satisfied: false, reason: "SUSPENDED" });
  assert.deepEqual(memberAuthority(null), { satisfied: false, reason: "NOT_ESTABLISHED" });
  for (const value of [{ id: " member-1", status: "ACTIVE" }, { id: "member-1", status: "UNKNOWN" }, { status: "ACTIVE" }, { id: "provider:subject", actorKind: "SERVICE", status: "UNKNOWN" }]) {
    assert.deepEqual(memberAuthority(value), { satisfied: false, reason: "INVALID_MEMBER" });
  }
});

test("ACTIVE and SUSPENDED provisioning preserve exact suspension evidence rules", () => {
  assert.throws(() => validateMemberProvisioning({ memberId: "member-1", actorKind: "HUMAN", email: "m@example.test", status: "SUSPENDED", provisioningReference: "provision://1" }));
  assert.throws(() => validateMemberProvisioning({ memberId: "member-1", actorKind: "HUMAN", email: "m@example.test", status: "ACTIVE", provisioningReference: "provision://1", suspensionReason: "not allowed" }));
  assert.equal(validateMemberProvisioning({ memberId: "member-1", actorKind: "HUMAN", email: "m@example.test", status: "SUSPENDED", provisioningReference: "provision://1", suspensionEffectiveAt: "2026-09-14T12:00:00.000Z", suspensionReason: " owner hold " }).suspensionReason, "owner hold");
});

test("MOD-0036 is registered exactly once as provider-neutral NRDC HUMAN Member authority", () => {
  assert.equal(memberIdentityManifest.id, "NRDC-MOD-0036");
  assert.equal(memberIdentityManifest.owner.organization, "NRDC");
  assert.equal(memberIdentityManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.deepEqual(memberIdentityManifest.capabilities, ["member.identity", "member.profile"]);
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0036"), memberIdentityManifest);
  assert.equal([...controlPlaneCanonicalRegistry.canonicalIds].filter((id) => id === "NRDC-MOD-0036").length, 1);
  assert.match(memberIdentityManifest.securityBoundary, /HUMAN Member persistence only/);
  assert.match(memberIdentityManifest.persistenceAuthority, /legacy role remain non-authoritative/);
});

test("canonical Member repository contract exposes no delete or downstream authority operation", async () => {
  const { PrismaMemberRepository } = await import("../../lib/foundation/prisma-member-repository.ts");
  assert.deepEqual(Object.getOwnPropertyNames(PrismaMemberRepository.prototype).sort(), ["changeStatus", "constructor", "provision", "read"]);
});
