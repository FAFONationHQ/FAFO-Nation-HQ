import { describe, expect, it } from "vitest";

import {
  evaluateCommunityRegistration,
} from "../../lib/foundation/community-registration-policy.ts";

const policy = {
  tenantId: "fafo-test",
  phase: "FOUNDER_ONLY",
  founderProvider: "clerk",
  founderProviderSubject: "user_synthetic_founder",
};

const founderIdentity = {
  provider: "clerk",
  providerSubject: "user_synthetic_founder",
  verifiedEmail: true,
};

const memberIdentity = {
  provider: "clerk",
  providerSubject: "user_synthetic_member",
  verifiedEmail: true,
};

const founder = {
  tenantId: "fafo-test",
  provider: "clerk",
  providerSubject: "user_synthetic_founder",
  memberNumber: 1n,
  memberStatus: "ACTIVE",
  membershipStatus: "ACTIVE",
  identityStatus: "ACTIVE",
};

const publicPolicy = {
  ...policy,
  phase: "PUBLIC_OPEN",
};

describe("community registration protection", () => {
  it("fails closed without configuration", () => {
    expect(evaluateCommunityRegistration(founderIdentity))
      .toEqual({ allowed: false, reason: "UNAVAILABLE" });
  });

  it("fails closed when registration is closed", () => {
    expect(evaluateCommunityRegistration(
      founderIdentity, { ...policy, phase: "CLOSED" }, null,
    )).toEqual({ allowed: false, reason: "CLOSED" });
  });

  it("allows the verified founder during founder-only registration", () => {
    expect(evaluateCommunityRegistration(
      founderIdentity, policy, null,
    )).toEqual({ allowed: true, mode: "FOUNDER" });
  });

  it("rejects an ordinary member before public opening", () => {
    expect(evaluateCommunityRegistration(
      memberIdentity, policy, null,
    )).toEqual({ allowed: false, reason: "FOUNDER_ONLY" });
  });

  it("rejects an unverified founder email", () => {
    expect(evaluateCommunityRegistration(
      { ...founderIdentity, verifiedEmail: false }, policy, null,
    )).toEqual({ allowed: false, reason: "UNVERIFIED_IDENTITY" });
  });

  it("rejects the same subject from a different provider", () => {
    expect(evaluateCommunityRegistration(
      { ...founderIdentity, provider: "other" }, policy, null,
    )).toEqual({ allowed: false, reason: "FOUNDER_ONLY" });
  });

  it("fails closed when founder persistence is unavailable", () => {
    expect(evaluateCommunityRegistration(
      founderIdentity, policy, undefined,
    )).toEqual({ allowed: false, reason: "UNAVAILABLE" });
  });

  it("rejects public opening before the founder is established", () => {
    expect(evaluateCommunityRegistration(
      memberIdentity, publicPolicy, null,
    )).toEqual({ allowed: false, reason: "FOUNDER_NOT_ESTABLISHED" });
  });

  it("does not allow duplicate founder registration", () => {
    expect(evaluateCommunityRegistration(
      founderIdentity, policy, founder,
    )).toEqual({ allowed: false, reason: "FOUNDER_ALREADY_ESTABLISHED" });
  });

  it("requires explicit public opening", () => {
    expect(evaluateCommunityRegistration(
      memberIdentity, policy, founder,
    )).toEqual({ allowed: false, reason: "FOUNDER_ONLY" });
  });

  it("allows ordinary registration after authorized opening", () => {
    expect(evaluateCommunityRegistration(
      memberIdentity, publicPolicy, founder,
    )).toEqual({ allowed: true, mode: "PUBLIC" });
  });

  it.each([
    { memberNumber: 2n },
    { tenantId: "different-tenant" },
    { providerSubject: "different-founder" },
    { provider: "other" },
    { memberStatus: "SUSPENDED" },
    { membershipStatus: "SUSPENDED" },
    { identityStatus: "REVOKED" },
  ])("rejects invalid founder state: case %#", (change) => {
    expect(evaluateCommunityRegistration(
      memberIdentity,
      publicPolicy,
      { ...founder, ...change },
    )).toEqual({ allowed: false, reason: "FOUNDER_STATE_INVALID" });
  });

  it("rejects unsupported registration phases", () => {
    expect(evaluateCommunityRegistration(
      founderIdentity, { ...policy, phase: "UNKNOWN" }, null,
    )).toEqual({ allowed: false, reason: "UNAVAILABLE" });
  });

  it("does not confer administrative privileges", () => {
    expect(Object.keys(evaluateCommunityRegistration(
      founderIdentity, policy, null,
    )).sort()).toEqual(["allowed", "mode"]);
  });
});