import { describe, expect, it, vi, beforeEach } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

vi.mock("../../lib/foundation/founder-webauthn.ts", () => ({
  verifyFounderEnrollment: vi.fn(),
  founderAuthenticationOptions: vi.fn(),
  verifyFounderAuthentication: vi.fn(),
}));

import {
  verifyFounderEnrollment,
  founderAuthenticationOptions,
  verifyFounderAuthentication,
} from "../../lib/foundation/founder-webauthn.ts";

import {
  canonicalOwnerRecoveryAuthorization,
} from "../../lib/foundation/owner-recovery-authorization.ts";

import {
  replacementCredentialFingerprint,
} from "../../lib/foundation/owner-recovery-credential-evidence.ts";

import {
  beginReplacementPossessionCeremony,
} from "../../lib/foundation/owner-recovery-replacement-possession.ts";

const oldHash = "b".repeat(64);
const credentialId = Buffer.from("replacement-credential").toString("base64url");
const oldId = Buffer.from("historical-credential").toString("base64url");
const publicKey = new Uint8Array([1, 2, 3, 4, 5, 6]);

function fixture(counter = 1) {
  const now = Date.now();
  const keys = generateKeyPairSync("ed25519");
  const der = keys.publicKey.export({ type: "spki", format: "der" });

  const material = {
    id: credentialId,
    publicKey: new Uint8Array(publicKey),
    counter,
  };

  const expected = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: createHash("sha256").update(der).digest("hex"),
    operation: "REPLACE_CREDENTIAL",
    targetId: oldId,
    replacementFingerprint: replacementCredentialFingerprint(material),
    issuedAt: now - 1000,
    expiresAt: now + 30000,
  };

  const signature = sign(
    null,
    Buffer.from(canonicalOwnerRecoveryAuthorization(expected)),
    keys.privateKey,
  );

  vi.mocked(verifyFounderEnrollment).mockResolvedValue(material);

  return {
    expected,
    authorization: structuredClone(expected),
    trustedPublicKeyDer: new Uint8Array(der),
    signature: new Uint8Array(signature),
    observedAt: now,
  };
}

async function prepare(counter = 1) {
  const f = fixture(counter);
  const ceremony = beginReplacementPossessionCeremony(f, oldHash);
  const possession = await ceremony.confirmEnrollment(
    { id: credentialId },
    f.expected,
  );
  return { f, ceremony, possession };
}

beforeEach(() => {
  vi.clearAllMocks();

  vi.mocked(founderAuthenticationOptions).mockResolvedValue({
    challenge: "unused-library-challenge",
    userVerification: "required",
    allowCredentials: [{ id: credentialId }],
  });

  vi.mocked(verifyFounderAuthentication).mockResolvedValue(2);
});

describe("replacement enrollment and possession composition", () => {
  it("requires a separate possession challenge for the enrolled credential", async () => {
    const { f, ceremony, possession } = await prepare();

    expect(possession.options.challenge).not.toBe(ceremony.challenge);
    expect(Buffer.from(possession.options.challenge, "base64url")).toHaveLength(32);
    expect(founderAuthenticationOptions)
      .toHaveBeenCalledExactlyOnceWith([credentialId]);

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();

    const result = await possession.confirmPossession(
      { id: credentialId },
      f.expected,
    );

    expect(verifyFounderAuthentication)
      .toHaveBeenCalledExactlyOnceWith(
        { id: credentialId },
        possession.options.challenge,
        { id: credentialId, publicKey, counter: 1 },
      );

    expect(result.status).toBe("POSSESSION_VERIFIED_NOT_AUTHORIZED");
    expect(result.authorizationId).toBe(f.expected.authorizationId);
    expect(result.incidentId).toBe(f.expected.incidentId);
    expect(result.credentialId).toBe(credentialId);
    expect(result.historicalCredentialId).toBe(oldId);
    expect(result.verifiedCounter).toBe(2);
    expect(result.enrollmentCounter).toBe(1);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("rejects repeated enrollment confirmation", async () => {
    const { f, ceremony } = await prepare();

    await expect(ceremony.confirmEnrollment(
      { id: credentialId }, f.expected,
    )).rejects.toThrow("REPLACEMENT_ENROLLMENT_CONSUMED");
  });

  it("rejects historical authenticator possession", async () => {
    const { f, possession } = await prepare();

    await expect(possession.confirmPossession(
      { id: oldId }, f.expected,
    )).rejects.toThrow("REPLACEMENT_POSSESSION_CREDENTIAL_MISMATCH");

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects substituted enrolled key material", async () => {
    const f = fixture();
    const ceremony = beginReplacementPossessionCeremony(f, oldHash);

    vi.mocked(verifyFounderEnrollment).mockResolvedValueOnce({
      id: credentialId,
      publicKey: new Uint8Array([9, 9, 9]),
      counter: 1,
    });

    await expect(ceremony.confirmEnrollment(
      { id: credentialId }, f.expected,
    )).rejects.toThrow();

    expect(founderAuthenticationOptions).not.toHaveBeenCalled();
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["identityId", "other-identity"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["incidentId", "other-incident"],
    ["authorizationId", "other-authorization"],
    ["replacementFingerprint", "e".repeat(64)],
  ])("rejects substituted possession plan %s", async (key, value) => {
    const { f, possession } = await prepare();

    const plan = { ...f.expected, [key]: value };

    await expect(possession.confirmPossession(
      { id: credentialId }, plan,
    )).rejects.toThrow("REPLACEMENT_POSSESSION_PLAN_MISMATCH");

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it.each([0, 1, -1, 1.5, 4294967296, NaN, Infinity])(
    "rejects invalid or nonadvancing counter %s",
    async counter => {
      const { f, possession } = await prepare();

      vi.mocked(verifyFounderAuthentication).mockResolvedValueOnce(counter);

      await expect(possession.confirmPossession(
        { id: credentialId }, f.expected,
      )).rejects.toThrow("REPLACEMENT_POSSESSION_COUNTER_DENIED");
    },
  );

  it("accepts a zero-counter authenticator under existing policy", async () => {
    const { f, possession } = await prepare(0);

    vi.mocked(verifyFounderAuthentication).mockResolvedValueOnce(0);

    const result = await possession.confirmPossession(
      { id: credentialId }, f.expected,
    );

    expect(result.verifiedCounter).toBe(0);
    expect(result.status).toBe("POSSESSION_VERIFIED_NOT_AUTHORIZED");
  });

  it("rejects concurrent possession confirmation", async () => {
    const { f, possession } = await prepare();

    const results = await Promise.allSettled([
      possession.confirmPossession({ id: credentialId }, f.expected),
      possession.confirmPossession({ id: credentialId }, f.expected),
    ]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    expect(verifyFounderAuthentication).toHaveBeenCalledTimes(1);
  });

  it("consumes failed assertion attempts", async () => {
    const { f, possession } = await prepare();

    vi.mocked(verifyFounderAuthentication)
      .mockRejectedValueOnce(new Error("ASSERTION_DENIED"));

    await expect(possession.confirmPossession(
      { id: credentialId }, f.expected,
    )).rejects.toThrow("ASSERTION_DENIED");

    await expect(possession.confirmPossession(
      { id: credentialId }, f.expected,
    )).rejects.toThrow("REPLACEMENT_POSSESSION_CONSUMED");
  });

  it("rejects expired possession before verification", async () => {
    const { f, possession } = await prepare();
    const clock = vi.spyOn(Date, "now").mockReturnValue(possession.expiresAt);

    try {
      await expect(possession.confirmPossession(
        { id: credentialId }, f.expected,
      )).rejects.toThrow("REPLACEMENT_POSSESSION_EXPIRED");

      expect(verifyFounderAuthentication).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("rejects expiry during assertion verification", async () => {
    const { f, possession } = await prepare();
    const clock = vi.spyOn(Date, "now");

    vi.mocked(verifyFounderAuthentication)
      .mockImplementationOnce(async () => {
        clock.mockReturnValue(possession.expiresAt);
        return 2;
      });

    try {
      await expect(possession.confirmPossession(
        { id: credentialId }, f.expected,
      )).rejects.toThrow("REPLACEMENT_POSSESSION_EXPIRED");
    } finally {
      clock.mockRestore();
    }
  });

  it("retains private challenge binding despite returned option mutation", async () => {
    const { f, possession } = await prepare();
    const original = possession.options.challenge;

    possession.options.challenge = "substituted";

    await possession.confirmPossession(
      { id: credentialId }, f.expected,
    );

    expect(verifyFounderAuthentication.mock.calls[0][1]).toBe(original);
  });

  it("rejects invalid recovery signature before enrollment", () => {
    const f = fixture();
    f.signature[0] ^= 1;

    expect(() => beginReplacementPossessionCeremony(f, oldHash))
      .toThrow("REPLACEMENT_AUTHORIZATION_DENIED");

    expect(verifyFounderEnrollment).not.toHaveBeenCalled();
  });
});
