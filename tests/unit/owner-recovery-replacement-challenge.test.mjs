import { describe, expect, it, vi, beforeEach } from "vitest";
import { generateKeyPairSync, createHash, sign } from "node:crypto";

vi.mock("../../lib/foundation/owner-recovery-credential-evidence.ts", () => ({
  verifyReplacementCredentialEvidence: vi.fn(),
}));

import {
  canonicalOwnerRecoveryAuthorization,
} from "../../lib/foundation/owner-recovery-authorization.ts";

import {
  verifyReplacementCredentialEvidence,
} from "../../lib/foundation/owner-recovery-credential-evidence.ts";

import {
  beginReplacementCredentialChallenge,
} from "../../lib/foundation/owner-recovery-replacement-challenge.ts";

function fixture() {
  const now = Date.now();
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");

  const der = publicKey.export({
    type: "spki",
    format: "der",
  });

  const expected = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: createHash("sha256").update(der).digest("hex"),
    operation: "REPLACE_CREDENTIAL",
    targetId: "b2xkLWNyZWRlbnRpYWw",
    replacementFingerprint: "a".repeat(64),
    issuedAt: now - 1000,
    expiresAt: now + 30000,
  };

  const signature = sign(
    null,
    Buffer.from(canonicalOwnerRecoveryAuthorization(expected)),
    privateKey,
  );

  return {
    expected,
    authorization: structuredClone(expected),
    trustedPublicKeyDer: new Uint8Array(der),
    signature: new Uint8Array(signature),
    observedAt: now,
  };
}

const oldHash = "b".repeat(64);

beforeEach(() => {
  vi.clearAllMocks();

  vi.mocked(verifyReplacementCredentialEvidence)
    .mockResolvedValue(Object.freeze({
      status: "VERIFIED_MATERIAL_NOT_AUTHORIZED",
      credentialId: "bmV3LWNyZWRlbnRpYWw",
      publicKeyBase64url: "a2V5",
      publicKeySha256: "c".repeat(64),
      counter: 0,
      replacementFingerprint: "a".repeat(64),
    }));
});

describe("replacement credential challenge", () => {
  it("issues a unique cryptographic challenge", () => {
    const f = fixture();
    const first = beginReplacementCredentialChallenge(f, oldHash);
    const second = beginReplacementCredentialChallenge(f, oldHash);

    expect(Buffer.from(first.challenge, "base64url")).toHaveLength(32);
    expect(first.challenge).not.toBe(second.challenge);
    expect(first.authorizationDigest).toBe(second.authorizationDigest);
    expect(first.expiresAt).toBeLessThanOrEqual(f.expected.expiresAt);
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("binds enrollment verification to exact authorized material", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);
    const response = { id: "replacement" };

    const result = await ceremony.confirm(response, f.expected);

    expect(verifyReplacementCredentialEvidence)
      .toHaveBeenCalledExactlyOnceWith(
        response,
        ceremony.challenge,
        f.expected.targetId,
        oldHash,
        f.expected.replacementFingerprint,
      );

    expect(result.status).toBe("ENROLLMENT_EVIDENCE_NOT_AUTHORIZED");
    expect(result.authorizationId).toBe(f.expected.authorizationId);
    expect(result.incidentId).toBe(f.expected.incidentId);
    expect(result.identityId).toBe(f.expected.identityId);
    expect(result.authorizationDigest).toBe(ceremony.authorizationDigest);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("rejects invalid recovery signatures", () => {
    const f = fixture();
    f.signature[0] ^= 1;

    expect(() => beginReplacementCredentialChallenge(f, oldHash))
      .toThrow("REPLACEMENT_AUTHORIZATION_DENIED");
  });

  it("rejects a substituted independent plan before issuance", () => {
    const f = fixture();
    f.expected.incidentId = "other-incident";

    expect(() => beginReplacementCredentialChallenge(f, oldHash))
      .toThrow("REPLACEMENT_AUTHORIZATION_DENIED");
  });

  it("rejects malformed historical key evidence", () => {
    expect(() => beginReplacementCredentialChallenge(fixture(), "invalid"))
      .toThrow("REPLACEMENT_AUTHORIZATION_DENIED");
  });

  it("rejects permission restoration as a credential ceremony", () => {
    const f = fixture();
    f.expected.operation = "RESTORE_PERMISSION_MANAGE";
    f.expected.replacementFingerprint = null;

    expect(() => beginReplacementCredentialChallenge(f, oldHash))
      .toThrow("REPLACEMENT_AUTHORIZATION_DENIED");
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["identityId", "other-identity"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["incidentId", "other-incident"],
    ["authorizationId", "other-authorization"],
    ["targetId", "b3RoZXItY3JlZGVudGlhbA"],
    ["replacementFingerprint", "d".repeat(64)],
    ["trustKeyId", "e".repeat(64)],
  ])("rejects confirmation substitution of %s", async (key, value) => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);
    const substituted = structuredClone(f.expected);
    substituted[key] = value;

    await expect(ceremony.confirm({}, substituted))
      .rejects.toThrow("REPLACEMENT_PLAN_MISMATCH");

    expect(verifyReplacementCredentialEvidence).not.toHaveBeenCalled();

    await expect(ceremony.confirm({}, f.expected))
      .rejects.toThrow("REPLACEMENT_CHALLENGE_CONSUMED");
  });

  it("rejects repeated successful confirmation", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);

    await ceremony.confirm({}, f.expected);

    await expect(ceremony.confirm({}, f.expected))
      .rejects.toThrow("REPLACEMENT_CHALLENGE_CONSUMED");

    expect(verifyReplacementCredentialEvidence).toHaveBeenCalledTimes(1);
  });

  it("consumes a failed enrollment attempt", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);

    vi.mocked(verifyReplacementCredentialEvidence)
      .mockRejectedValueOnce(new Error("INVALID_ENROLLMENT"));

    await expect(ceremony.confirm({}, f.expected))
      .rejects.toThrow("INVALID_ENROLLMENT");

    await expect(ceremony.confirm({}, f.expected))
      .rejects.toThrow("REPLACEMENT_CHALLENGE_CONSUMED");

    expect(verifyReplacementCredentialEvidence).toHaveBeenCalledTimes(1);
  });

  it("denies concurrent confirmation", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);

    const first = ceremony.confirm({}, f.expected);
    const second = ceremony.confirm({}, f.expected);

    const results = await Promise.allSettled([first, second]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    expect(verifyReplacementCredentialEvidence).toHaveBeenCalledTimes(1);
  });

  it("rejects expiry before confirmation", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);
    const clock = vi.spyOn(Date, "now")
      .mockReturnValue(ceremony.expiresAt);

    try {
      await expect(ceremony.confirm({}, f.expected))
        .rejects.toThrow("REPLACEMENT_CHALLENGE_EXPIRED");

      expect(verifyReplacementCredentialEvidence).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("rejects expiry during asynchronous enrollment verification", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);
    const clock = vi.spyOn(Date, "now");

    vi.mocked(verifyReplacementCredentialEvidence)
      .mockImplementationOnce(async () => {
        clock.mockReturnValue(ceremony.expiresAt);
        return {};
      });

    try {
      await expect(ceremony.confirm({}, f.expected))
        .rejects.toThrow("REPLACEMENT_CHALLENGE_EXPIRED");
    } finally {
      clock.mockRestore();
    }
  });

  it("rejects backward wall-clock movement", async () => {
    const f = fixture();
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);
    const clock = vi.spyOn(Date, "now")
      .mockReturnValue(f.expected.issuedAt - 1000);

    try {
      await expect(ceremony.confirm({}, f.expected))
        .rejects.toThrow("REPLACEMENT_CHALLENGE_EXPIRED");
    } finally {
      clock.mockRestore();
    }
  });

  it("retains a private snapshot of authorization material", async () => {
    const f = fixture();
    const original = structuredClone(f.expected);
    const ceremony = beginReplacementCredentialChallenge(f, oldHash);

    f.expected.incidentId = "changed";
    f.authorization.incidentId = "changed";
    f.signature.fill(0);
    f.trustedPublicKeyDer.fill(0);

    const result = await ceremony.confirm({}, original);

    expect(result.incidentId).toBe(original.incidentId);
    expect(result.status).toBe("ENROLLMENT_EVIDENCE_NOT_AUTHORIZED");
  });
});
