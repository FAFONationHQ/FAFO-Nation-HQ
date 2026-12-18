import { describe, expect, it } from "vitest";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";

import {
  canonicalOwnerRecoveryAuthorization,
  ownerRecoveryKeyFingerprint,
} from "../../lib/foundation/owner-recovery-authorization.ts";

import {
  replacementCredentialFingerprint,
} from "../../lib/foundation/owner-recovery-credential-evidence.ts";

import {
  beginReplacementPossessionCeremony,
} from "../../lib/foundation/owner-recovery-replacement-possession.ts";

const hash = value =>
  createHash("sha256").update(value).digest();

const b64 = value =>
  Buffer.from(value).toString("base64url");

const origin = "https://www.fafonationhq.com";
const rpID = "www.fafonationhq.com";

function device() {
  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const jwk = keys.publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([
    Buffer.from("a5010203262001215820", "hex"),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from("225820", "hex"),
    Buffer.from(jwk.y, "base64url"),
  ]);

  return {
    keys,
    cose,
    id: b64(randomBytes(32)),
  };
}

function cborBytes(bytes) {
  if (bytes.length < 24) {
    return Buffer.concat([
      Buffer.from([0x40 + bytes.length]),
      bytes,
    ]);
  }

  if (bytes.length <= 255) {
    return Buffer.concat([
      Buffer.from([0x58, bytes.length]),
      bytes,
    ]);
  }

  throw new Error("Unexpected synthetic fixture length");
}

function clientData(type, challenge, actualOrigin = origin) {
  return Buffer.from(JSON.stringify({
    type,
    challenge,
    origin: actualOrigin,
    crossOrigin: false,
  }));
}

function registration(d, challenge, overrides = {}) {
  const client = clientData(
    "webauthn.create",
    overrides.challenge ?? challenge,
    overrides.origin ?? origin,
  );

  const id = Buffer.from(d.id, "base64url");
  const counter = Buffer.alloc(4);
  const idLength = Buffer.alloc(2);

  counter.writeUInt32BE(overrides.counter ?? 0);
  idLength.writeUInt16BE(id.length);

  const authData = Buffer.concat([
    hash(overrides.rpID ?? rpID),
    Buffer.from([overrides.flags ?? 0x45]),
    counter,
    Buffer.alloc(16),
    idLength,
    id,
    d.cose,
  ]);

  // CBOR: { fmt: "none", attStmt: {}, authData: bytes }
  const attestationObject = Buffer.concat([
    Buffer.from("a363666d74646e6f6e656761747453746d74a0686175746844617461", "hex"),
    cborBytes(authData),
  ]);

  return {
    id: d.id,
    rawId: d.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64(client),
      attestationObject: b64(attestationObject),
      transports: ["internal"],
    },
  };
}

function assertion(d, challenge, overrides = {}) {
  const client = clientData(
    "webauthn.get",
    overrides.challenge ?? challenge,
    overrides.origin ?? origin,
  );

  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(overrides.counter ?? 1);

  const authData = Buffer.concat([
    hash(overrides.rpID ?? rpID),
    Buffer.from([overrides.flags ?? 0x05]),
    counter,
  ]);

  const signature = sign(
    "sha256",
    Buffer.concat([authData, hash(client)]),
    overrides.signingKey ?? d.keys.privateKey,
  );

  if (overrides.corruptSignature) {
    signature[signature.length - 1] ^= 1;
  }

  return {
    id: d.id,
    rawId: d.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64(client),
      authenticatorData: b64(authData),
      signature: b64(signature),
    },
  };
}

function fixture() {
  const replacement = device();
  const historical = device();
  const recovery = generateKeyPairSync("ed25519");

  const der = recovery.publicKey.export({
    type: "spki",
    format: "der",
  });

  const now = Date.now();

  const expected = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: ownerRecoveryKeyFingerprint(der),
    operation: "REPLACE_CREDENTIAL",
    targetId: historical.id,
    replacementFingerprint: replacementCredentialFingerprint({
      id: replacement.id,
      publicKey: new Uint8Array(replacement.cose),
      counter: 0,
    }),
    issuedAt: now - 1000,
    expiresAt: now + 30000,
  };

  const input = {
    expected,
    authorization: structuredClone(expected),
    trustedPublicKeyDer: new Uint8Array(der),
    signature: new Uint8Array(sign(
      null,
      Buffer.from(canonicalOwnerRecoveryAuthorization(expected)),
      recovery.privateKey,
    )),
    observedAt: now,
  };

  const ceremony = beginReplacementPossessionCeremony(
    input,
    hash(historical.cose).toString("hex"),
  );

  return { replacement, historical, expected, ceremony };
}

async function prepared() {
  const f = fixture();

  const possession = await f.ceremony.confirmEnrollment(
    registration(f.replacement, f.ceremony.challenge),
    f.expected,
  );

  return { ...f, possession };
}

describe("real synthetic replacement WebAuthn cryptography", () => {
  it("verifies enrollment and independent ES256 possession with real Ed25519 authorization", async () => {
    const f = await prepared();

    expect(f.possession.options.userVerification).toBe("required");
    expect(f.possession.options.challenge).not.toBe(f.ceremony.challenge);

    const result = await f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge),
      f.expected,
    );

    expect(result.status).toBe("POSSESSION_VERIFIED_NOT_AUTHORIZED");
    expect(result.credentialId).toBe(f.replacement.id);
    expect(result.historicalCredentialId).toBe(f.historical.id);
    expect(result.publicKeySha256).toBe(
      hash(f.replacement.cose).toString("hex"),
    );
    expect(result.replacementFingerprint).toBe(
      f.expected.replacementFingerprint,
    );
    expect(result.enrollmentCounter).toBe(0);
    expect(result.verifiedCounter).toBe(1);
  });

  it.each([
    ["wrong challenge", { challenge: b64(randomBytes(32)) }],
    ["wrong origin", { origin: "https://invalid.example" }],
    ["wrong RP", { rpID: "invalid.example" }],
    ["missing UV", { flags: 0x41 }],
    ["missing UP", { flags: 0x44 }],
  ])("rejects enrollment with %s", async (_, overrides) => {
    const f = fixture();

    await expect(f.ceremony.confirmEnrollment(
      registration(f.replacement, f.ceremony.challenge, overrides),
      f.expected,
    )).rejects.toThrow();
  });

  it("rejects enrollment of a different credential", async () => {
    const f = fixture();

    await expect(f.ceremony.confirmEnrollment(
      registration(device(), f.ceremony.challenge),
      f.expected,
    )).rejects.toThrow();
  });

  it("rejects a substituted public key with the authorized credential ID", async () => {
    const f = fixture();
    const other = { ...device(), id: f.replacement.id };

    await expect(f.ceremony.confirmEnrollment(
      registration(other, f.ceremony.challenge),
      f.expected,
    )).rejects.toThrow();
  });

  it.each([
    ["wrong challenge", { challenge: b64(randomBytes(32)) }],
    ["wrong origin", { origin: "https://invalid.example" }],
    ["wrong RP", { rpID: "invalid.example" }],
    ["missing UV", { flags: 0x01 }],
    ["missing UP", { flags: 0x04 }],
    ["corrupted signature", { corruptSignature: true }],
  ])("rejects possession with %s", async (_, overrides) => {
    const f = await prepared();

    await expect(f.possession.confirmPossession(
      assertion(
        f.replacement,
        f.possession.options.challenge,
        overrides,
      ),
      f.expected,
    )).rejects.toThrow();
  });

  it("rejects an assertion signed by the historical private key", async () => {
    const f = await prepared();

    await expect(f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge, {
        signingKey: f.historical.keys.privateKey,
      }),
      f.expected,
    )).rejects.toThrow();
  });

  it("rejects enrollment challenge reuse for possession", async () => {
    const f = await prepared();

    await expect(f.possession.confirmPossession(
      assertion(f.replacement, f.ceremony.challenge),
      f.expected,
    )).rejects.toThrow();
  });

  it("rejects assertion replay after successful possession", async () => {
    const f = await prepared();

    const response = assertion(
      f.replacement,
      f.possession.options.challenge,
    );

    await f.possession.confirmPossession(response, f.expected);

    await expect(f.possession.confirmPossession(
      response,
      f.expected,
    )).rejects.toThrow("REPLACEMENT_POSSESSION_CONSUMED");
  });

  it("rejects a nonadvancing real authenticator counter", async () => {
    const f = fixture();

    const possession = await f.ceremony.confirmEnrollment(
      registration(f.replacement, f.ceremony.challenge, {
        counter: 5,
      }),
      f.expected,
    );

    await expect(possession.confirmPossession(
      assertion(f.replacement, possession.options.challenge, {
        counter: 5,
      }),
      f.expected,
    )).rejects.toThrow();
  });

  it("retains supported zero-counter authenticator behavior", async () => {
    const f = await prepared();

    const result = await f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge, {
        counter: 0,
      }),
      f.expected,
    );

    expect(result.verifiedCounter).toBe(0);
  });
});
