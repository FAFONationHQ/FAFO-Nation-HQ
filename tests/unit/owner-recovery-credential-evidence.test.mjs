import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/foundation/founder-webauthn.ts", () => ({
  verifyFounderEnrollment: vi.fn(),
}));

import {
  verifyFounderEnrollment,
} from "../../lib/foundation/founder-webauthn.ts";

import {
  replacementCredentialFingerprint,
  verifyReplacementCredentialEvidence,
} from "../../lib/foundation/owner-recovery-credential-evidence.ts";

const id = value => Buffer.from(value).toString("base64url");
const hash = value => createHash("sha256").update(value).digest("hex");

const oldId = id("historical-credential");
const oldKey = new Uint8Array([4, 5, 6]);
const challenge = Buffer.alloc(32, 7).toString("base64url");

function fixture() {
  return {
    id: id("replacement-credential"),
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
  };
}

function verify(material, overrides = {}) {
  verifyFounderEnrollment.mockResolvedValue(material);

  return verifyReplacementCredentialEvidence(
    { id: material.id },
    overrides.challenge ?? challenge,
    overrides.oldId ?? oldId,
    overrides.oldHash ?? hash(oldKey),
    overrides.fingerprint ?? replacementCredentialFingerprint(material),
  );
}

beforeEach(() => vi.resetAllMocks());

describe("replacement credential evidence preparation", () => {
  it("produces deterministic versioned key identity", () => {
    const material = fixture();
    const expected = hash(JSON.stringify([
      "nrdc-owner-replacement-credential-v1",
      material.id,
      Buffer.from(material.publicKey).toString("base64url"),
    ]));

    expect(replacementCredentialFingerprint(material)).toBe(expected);
    expect(replacementCredentialFingerprint({
      ...material, counter: 5,
    })).toBe(expected);
  });

  it("binds both credential ID and key bytes", () => {
    const material = fixture();
    const fingerprint = replacementCredentialFingerprint(material);

    expect(replacementCredentialFingerprint({
      ...material, id: id("other-credential"),
    })).not.toBe(fingerprint);

    expect(replacementCredentialFingerprint({
      ...material, publicKey: oldKey,
    })).not.toBe(fingerprint);
  });

  it("reuses the existing verifier and returns immutable evidence", async () => {
    const material = fixture();
    const evidence = await verify(material);

    expect(verifyFounderEnrollment).toHaveBeenCalledTimes(1);
    expect(verifyFounderEnrollment).toHaveBeenCalledWith(
      { id: material.id }, challenge,
    );
    expect(evidence.status).toBe("VERIFIED_MATERIAL_NOT_AUTHORIZED");
    expect(evidence.credentialId).toBe(material.id);
    expect(evidence.publicKeySha256).toBe(hash(material.publicKey));
    expect(evidence.counter).toBe(0);
    expect(Object.isFrozen(evidence)).toBe(true);

    material.publicKey[0] = 255;
    expect(evidence.publicKeyBase64url).toBe("AQID");
  });

  it("rejects reuse of the historical credential ID", async () => {
    await expect(verify({
      ...fixture(), id: oldId,
    })).rejects.toThrow();
  });

  it("rejects reuse of historical key material", async () => {
    await expect(verify({
      ...fixture(), publicKey: oldKey,
    })).rejects.toThrow();
  });

  it("rejects replacement substitution", async () => {
    await expect(verify(fixture(), {
      fingerprint: "a".repeat(64),
    })).rejects.toThrow();
  });

  it("rejects malformed expected fingerprints before verification", async () => {
    await expect(verify(fixture(), {
      fingerprint: "invalid",
    })).rejects.toThrow();

    expect(verifyFounderEnrollment).not.toHaveBeenCalled();
  });

  it("rejects insufficient challenge material", async () => {
    await expect(verify(fixture(), {
      challenge: id("short"),
    })).rejects.toThrow();

    expect(verifyFounderEnrollment).not.toHaveBeenCalled();
  });

  it("propagates rejection from the existing WebAuthn verifier", async () => {
    const material = fixture();
    verifyFounderEnrollment.mockRejectedValue(
      new Error("ENROLLMENT_DENIED"),
    );

    await expect(verifyReplacementCredentialEvidence(
      { id: material.id },
      challenge,
      oldId,
      hash(oldKey),
      replacementCredentialFingerprint(material),
    )).rejects.toThrow("ENROLLMENT_DENIED");
  });

  it.each([
    { id: "" },
    { id: "invalid=" },
    { id: "a" },
    { id: "a".repeat(1025) },
    { publicKey: new Uint8Array() },
    { publicKey: new Uint8Array(8193) },
    { publicKey: [1, 2, 3] },
    { counter: -1 },
    { counter: 0.5 },
    { counter: 4294967296 },
    { counter: NaN },
  ])("rejects malformed credential material: %j", override => {
    expect(() => replacementCredentialFingerprint({
      ...fixture(), ...override,
    })).toThrow();
  });
});
