import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
}));

vi.mock("../../lib/foundation/founder-registration-production.ts", () => ({
  createProductionFounderFirstFactorAuthority: () => ({
    verify: mocks.verify,
  }),
}));

import {
  createFounderWebAuthnObservationAuthority,
} from "../../lib/foundation/founder-webauthn-service.ts";

import {
  createPrivilegedSessionVerificationAuthority,
} from "../../lib/foundation/privileged-session-verification.ts";

import {
  validateVerifiedSessionEvidence,
} from "../../lib/foundation/verified-session-evidence.ts";

const now = Date.parse("2026-12-13T20:00:00Z");
const at = offset => new Date(now + offset);
const evaluatedAt = at(0).toISOString();

const owner = {
  identityId: "test-identity",
  membershipId: "test-membership",
  memberId: "test-member",
  tenantId: "test-tenant",
};

const identity = {
  authorityId: "founder-device-observation",
  authorityVersion: 1,
};

const policy = {
  maximumFirstFactorAgeMs: 300000,
  maximumSecondFactorAgeMs: 120000,
};

function liveFactor(overrides = {}) {
  return {
    status: "FIRST_FACTOR_VERIFIED",
    provider: "clerk",
    providerSubject: "user_test",
    tenantId: owner.tenantId,
    sessionId: "sess_test",
    firstFactorVerifiedAt: at(-60000).toISOString(),
    freshUntil: at(60000).toISOString(),
    verificationReference: "synthetic-first-factor",
    ...overrides,
  };
}

function harness() {
  const proof = {
    ...owner,
    purpose: "AUTHENTICATE",
    sessionId: "sess_test",
    createdAt: at(-90000),
    consumedAt: at(-40000),
    verifiedAt: at(-39000),
    expiresAt: at(30000),
    verifiedCredentialId: "dGVzdC1jcmVkZW50aWFs",
    firstFactorVerifiedAt: at(-90000),
    verificationReference: "a".repeat(64),
  };

  const credential = {
    ...owner,
    id: proof.verifiedCredentialId,
    createdAt: at(-600000),
    lastUsedAt: at(-39500),
    revokedAt: null,
  };

  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([owner]),
    founderWebAuthnChallenge: {
      findUnique: vi.fn().mockResolvedValue(proof),
    },
    founderWebAuthnCredential: {
      findFirst: vi.fn().mockResolvedValue(credential),
    },
  };

  const db = {
    $transaction: vi.fn(async callback => callback(tx)),
  };

  const observation = createFounderWebAuthnObservationAuthority(
    db, {}, identity,
  );

  const verifier = createPrivilegedSessionVerificationAuthority(
    observation, policy,
  );

  return {
    proof, credential, tx, db, observation,
    verify: () => validateVerifiedSessionEvidence(
      "synthetic-token", evaluatedAt, verifier,
    ),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.resetAllMocks();
  mocks.verify.mockResolvedValue(liveFactor());
});

afterEach(() => vi.useRealTimers());

describe("founder persistent privileged observation", () => {
  it("feeds genuine-shaped persistent evidence through the existing verifier", async () => {
    const h = harness();
    const result = await h.verify();

    expect(result.status).toBe("EVIDENCE_VALID");
    expect(result.evidence.sessionId).toBe("sess_test");
    expect(result.evidence.authenticatedAt).toBe(at(-90000).toISOString());
    expect(result.evidence.freshUntil).toBe(at(30000).toISOString());

    expect(h.tx.founderWebAuthnCredential.findFirst)
      .toHaveBeenCalledWith({
        where: {
          ...owner,
          id: h.proof.verifiedCredentialId,
          revokedAt: null,
        },
      });
  });

  it.each([
    ["sessionId", "sess_other"],
    ["tenantId", "other-tenant"],
    ["identityId", "other-identity"],
    ["membershipId", "other-membership"],
    ["memberId", "other-member"],
    ["purpose", "ENROLL"],
    ["verifiedAt", null],
    ["verifiedAt", at(1)],
    ["consumedAt", null],
    ["expiresAt", at(0)],
    ["verificationReference", "invalid"],
    ["verifiedCredentialId", null],
  ])("rejects altered proof field %s", async (key, value) => {
    const h = harness();
    h.proof[key] = value;
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("denies enrollment without persistent authentication proof", async () => {
    const h = harness();
    h.tx.founderWebAuthnChallenge.findUnique.mockResolvedValue(null);
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("denies revoked credentials", async () => {
    const h = harness();
    h.credential.revokedAt = at(-1);
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("denies missing credentials", async () => {
    const h = harness();
    h.tx.founderWebAuthnCredential.findFirst.mockResolvedValue(null);
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("denies inactive canonical identity or membership", async () => {
    const h = harness();
    h.tx.$queryRaw.mockResolvedValue([]);
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("denies an invalid live first factor", async () => {
    const h = harness();
    mocks.verify.mockResolvedValue({ status: "DENIED" });
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("requires new device proof after a newer first factor", async () => {
    const h = harness();
    mocks.verify.mockResolvedValue(liveFactor({
      firstFactorVerifiedAt: at(-1000).toISOString(),
    }));
    expect((await h.verify()).status).toBe("DENIED");
  });

  it("cannot extend the live provider deadline", async () => {
    const h = harness();
    mocks.verify.mockResolvedValue(liveFactor({
      freshUntil: at(5000).toISOString(),
    }));

    const result = await h.verify();

    expect(result.status).toBe("EVIDENCE_VALID");
    expect(result.evidence.freshUntil).toBe(at(5000).toISOString());
  });

  it("fails closed when persistence is unavailable", async () => {
    const h = harness();
    h.db.$transaction.mockRejectedValue(new Error("synthetic failure"));
    expect((await h.verify()).status).toBe("UNAVAILABLE");
  });

  it("rejects a mismatched credential fingerprint", async () => {
    const h = harness();

    const result = await h.observation.observe({
      credential: "synthetic-token",
      binding: {
        evaluatedAt,
        credentialFingerprint: "b".repeat(64),
      },
    });

    expect(result.status).toBe("DENIED");
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});