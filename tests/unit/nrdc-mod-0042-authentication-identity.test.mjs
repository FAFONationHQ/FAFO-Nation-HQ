import assert from "node:assert/strict";
import { test } from "vitest";

import {
  AUTHENTICATION_IDENTITY_STATUSES,
  AUTHENTICATION_PROVIDER_MAX_LENGTH,
  AUTHENTICATION_PROVIDER_SUBJECT_MAX_LENGTH,
  authenticationIdentityDecision,
  canonicalAuthenticationProvider,
  exactProviderSubject,
  validateAuthenticationRevocation,
  validateTrustedAuthenticationLink,
} from "../../lib/foundation/authentication-identity.ts";
import { authenticationIdentityManifest, controlPlaneCanonicalRegistry } from "../../lib/foundation/fafo-composition.ts";

const assertion = (overrides = {}) => ({
  actorKind: "HUMAN",
  purpose: "CUSTOMER_AUTHENTICATION",
  provider: "managed-auth.v1",
  providerSubject: "Subject.Mixed-1",
  verifiedAt: "2026-09-14T12:00:00.000Z",
  verificationReference: "adapter-proof://assertion/1",
  ...overrides,
});

const record = (overrides = {}) => ({
  id: "auth-map-1",
  memberId: "member-1",
  provider: "managed-auth.v1",
  providerSubject: "Subject.Mixed-1",
  status: "ACTIVE",
  verifiedAt: "2026-09-14T12:00:00.000Z",
  verificationReference: "adapter-proof://assertion/1",
  createdAt: "2026-09-14T12:00:01.000Z",
  updatedAt: "2026-09-14T12:00:01.000Z",
  ...overrides,
});

test("provider keys are bounded canonical lowercase ASCII and never transformed", () => {
  assert.equal(canonicalAuthenticationProvider("managed-auth.v1"), "managed-auth.v1");
  assert.equal(canonicalAuthenticationProvider("a".repeat(AUTHENTICATION_PROVIDER_MAX_LENGTH)), "a".repeat(AUTHENTICATION_PROVIDER_MAX_LENGTH));
  for (const value of ["", " Managed", "managed ", "Managed", "managed/auth", `a${"b".repeat(AUTHENTICATION_PROVIDER_MAX_LENGTH)}`]) {
    assert.throws(() => canonicalAuthenticationProvider(value));
  }
});

test("providerSubject is exact opaque case-sensitive data and is never transformed", () => {
  assert.equal(exactProviderSubject("Subject.Mixed-1"), "Subject.Mixed-1");
  assert.notEqual(exactProviderSubject("Subject.Mixed-1"), exactProviderSubject("subject.mixed-1"));
  for (const value of ["", "   ", " subject", "subject ", "x".repeat(AUTHENTICATION_PROVIDER_SUBJECT_MAX_LENGTH + 1)]) {
    assert.throws(() => exactProviderSubject(value));
  }
});

test("trusted links require explicit HUMAN customer verification evidence and preserve exact mapping values", () => {
  const value = validateTrustedAuthenticationLink({ memberId: "member-1", assertion: assertion({ verifiedEmail: true }) });
  assert.equal(value.memberId, "member-1");
  assert.equal(value.assertion.provider, "managed-auth.v1");
  assert.equal(value.assertion.providerSubject, "Subject.Mixed-1");
  assert.equal(value.assertion.verifiedEmail, true);
  for (const invalid of [
    assertion({ actorKind: "SERVICE" }),
    assertion({ purpose: "WEBHOOK" }),
    assertion({ verifiedAt: "not-a-date" }),
    assertion({ verificationReference: " " }),
  ]) assert.throws(() => validateTrustedAuthenticationLink({ memberId: "member-1", assertion: invalid }));
  assert.deepEqual(Object.keys(value.assertion).sort(), ["actorKind", "provider", "providerSubject", "purpose", "verificationReference", "verifiedAt", "verifiedEmail"]);
});

test("mapping decisions fail closed without granting downstream authority", () => {
  const active = authenticationIdentityDecision(record({ email: "ignored@example.test", tenantId: "tenant-a", role: "ADMIN", permissions: ["*"] }));
  assert.equal(active.established, true);
  assert.equal(active.memberId, "member-1");
  assert.deepEqual(authenticationIdentityDecision(null), { established: false, reason: "NOT_ESTABLISHED" });
  assert.deepEqual(authenticationIdentityDecision(record({ id: "" })), { established: false, reason: "INVALID_MAPPING" });
  assert.deepEqual(authenticationIdentityDecision(record({ provider: "Invalid" })), { established: false, reason: "INVALID_MAPPING" });
  assert.deepEqual(authenticationIdentityDecision(record({ status: "ACTIVE", revokedAt: "2026-09-14T13:00:00.000Z", revocationReason: "contradiction" })), { established: false, reason: "INVALID_MAPPING" });
  assert.equal(authenticationIdentityDecision(record({ status: "REVOKED", revokedAt: "2026-09-14T13:00:00.000Z", revocationReason: "owner-revoked" })).reason, "REVOKED");
});

test("revocation evidence is required and REVOKED is terminal in the repository contract", async () => {
  assert.deepEqual(AUTHENTICATION_IDENTITY_STATUSES, ["ACTIVE", "REVOKED"]);
  assert.equal(validateAuthenticationRevocation({ provider: "managed", providerSubject: "subject", revokedAt: "2026-09-14T13:00:00.000Z", revocationReason: "compromised" }).revocationReason, "compromised");
  assert.throws(() => validateAuthenticationRevocation({ provider: "managed", providerSubject: "subject", revokedAt: "2026-09-14T13:00:00.000Z", revocationReason: " " }));
  const { PrismaAuthenticationIdentityRepository } = await import("../../lib/foundation/prisma-authentication-identity-repository.ts");
  assert.deepEqual(Object.getOwnPropertyNames(PrismaAuthenticationIdentityRepository.prototype).sort(), ["constructor", "link", "listForMember", "resolve", "revoke"]);
});

test("MOD-0042 is registered once as NRDC-owned provider-neutral mapping authority dependent on MOD-0036", () => {
  assert.equal(authenticationIdentityManifest.id, "NRDC-MOD-0042");
  assert.equal(authenticationIdentityManifest.owner.organization, "NRDC");
  assert.equal(authenticationIdentityManifest.implementation.providerBinding.kind, "PROVIDER_NEUTRAL");
  assert.deepEqual(authenticationIdentityManifest.dependencies.map(({ moduleId }) => moduleId), ["NRDC-MOD-0036"]);
  assert.equal(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0042"), authenticationIdentityManifest);
  assert.equal([...controlPlaneCanonicalRegistry.canonicalIds].filter((id) => id === "NRDC-MOD-0042").length, 1);
  assert.match(authenticationIdentityManifest.isolationContract, /grants no Member lifecycle, Tenant, role, permission, customer, trusted-context, or GalleryAccess authority/);
});
