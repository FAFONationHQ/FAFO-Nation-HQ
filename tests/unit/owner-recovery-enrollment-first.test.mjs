import { vi } from "vitest";
import { qualifyCredentialRecoveryMutation,
         qualifyPermissionRecoveryMutation }
  from "../../lib/foundation/owner-recovery-transaction-boundary";

import { describe, expect, it } from "vitest";
import {
  createHash, generateKeyPairSync, randomBytes, sign,
} from "node:crypto";
import {
  canonicalOwnerRecoveryAuthorization,
  ownerRecoveryKeyFingerprint,
} from "../../lib/foundation/owner-recovery-authorization.ts";
import {
  beginEnrollmentFirstRecovery as originalEnrollmentFirstRecovery,
} from "../../lib/foundation/owner-recovery-enrollment-first.ts";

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


async function fixture() {
  const historical = device();
  const recovery = generateKeyPairSync("ed25519");
  const der = recovery.publicKey.export({
    type: "spki", format: "der",
  });

  const scope = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: ownerRecoveryKeyFingerprint(der),
    operation: "REPLACE_CREDENTIAL",
    targetId: historical.id,
  };

  const ceremony = await beginEnrollmentFirstRecovery(
    scope, der, historical.cose,
  );

  // Replacement key is generated AFTER enrollment begins.
  const replacement = device();

  const signatureFor = authorization => sign(
    null,
    Buffer.from(canonicalOwnerRecoveryAuthorization(authorization)),
    recovery.privateKey,
  );

  return {
    historical, replacement, ceremony, signatureFor,
  };
}

async function enrolled() {
  const f = await fixture();
  const enrollment = await f.ceremony.confirmEnrollment(
    registration(f.replacement, f.ceremony.options.challenge),
  );
  return { ...f, enrollment };
}

async function authorized() {
  const f = await enrolled();
  const possession = await f.enrollment.confirmAuthorization(
    f.enrollment.expected,
    f.signatureFor(f.enrollment.expected),
  );
  return { ...f, possession };
}

describe("enrollment-first real recovery cryptography", () => {
  it("generates credential before signing and proves fresh possession", async () => {
    const f = await authorized();

    expect(f.enrollment.status)
      .toBe("ENROLLMENT_VERIFIED_NOT_AUTHORIZED");

    expect(f.possession.options.challenge)
      .not.toBe(f.ceremony.options.challenge);

    const result = await f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge),
    );

    expect(result.status)
      .toBe("POSSESSION_VERIFIED_NOT_AUTHORIZED");
    expect(result.credentialId).toBe(f.replacement.id);
    expect(result.replacementFingerprint)
      .toBe(f.enrollment.expected.replacementFingerprint);
    expect(result.verifiedCounter).toBe(1);
  });

  it.each([
    ["challenge", { challenge: b64(randomBytes(32)) }],
    ["origin", { origin: "https://invalid.example" }],
    ["RP", { rpID: "invalid.example" }],
    ["UV", { flags: 0x41 }],
    ["UP", { flags: 0x44 }],
  ])("rejects invalid enrollment %s", async (_, overrides) => {
    const f = await fixture();

    await expect(f.ceremony.confirmEnrollment(
      registration(
        f.replacement, f.ceremony.options.challenge, overrides,
      ),
    )).rejects.toThrow();
  });

  it("rejects historical credential", async () => {
    const f = await fixture();

    await expect(f.ceremony.confirmEnrollment(
      registration(f.historical, f.ceremony.options.challenge),
    )).rejects.toThrow();
  });

  it("rejects historical key with new credential ID", async () => {
    const f = await fixture();
    const reused = { ...f.historical, id: f.replacement.id };

    await expect(f.ceremony.confirmEnrollment(
      registration(reused, f.ceremony.options.challenge),
    )).rejects.toThrow();
  });

  it("rejects enrollment replay", async () => {
    const f = await enrolled();

    await expect(f.ceremony.confirmEnrollment(
      registration(f.replacement, f.ceremony.options.challenge),
    )).rejects.toThrow("ENROLLMENT_CONSUMED");
  });

  it.each([
    ["incidentId", "different-incident"],
    ["tenantId", "different-tenant"],
    ["identityId", "different-identity"],
    ["replacementFingerprint", "f".repeat(64)],
  ])("rejects independently signed substitution of %s", async (field, value) => {
    const f = await enrolled();
    const changed = { ...f.enrollment.expected, [field]: value };

    await expect(f.enrollment.confirmAuthorization(
      changed, f.signatureFor(changed),
    )).rejects.toThrow("SIGNATURE_DENIED");
  });

  it("rejects invalid recovery signature", async () => {
    const f = await enrolled();

    await expect(f.enrollment.confirmAuthorization(
      f.enrollment.expected, randomBytes(64),
    )).rejects.toThrow("SIGNATURE_DENIED");
  });

  it("consumes failed authorization attempts", async () => {
    const f = await enrolled();

    await expect(f.enrollment.confirmAuthorization(
      f.enrollment.expected, randomBytes(64),
    )).rejects.toThrow();

    await expect(f.enrollment.confirmAuthorization(
      f.enrollment.expected,
      f.signatureFor(f.enrollment.expected),
    )).rejects.toThrow("AUTHORIZATION_CONSUMED");
  });

  it.each([
    ["challenge", { challenge: b64(randomBytes(32)) }],
    ["origin", { origin: "https://invalid.example" }],
    ["RP", { rpID: "invalid.example" }],
    ["UV", { flags: 0x01 }],
    ["UP", { flags: 0x04 }],
    ["signature", { corruptSignature: true }],
  ])("rejects invalid possession %s", async (_, overrides) => {
    const f = await authorized();

    await expect(f.possession.confirmPossession(
      assertion(
        f.replacement, f.possession.options.challenge, overrides,
      ),
    )).rejects.toThrow();
  });

  it("rejects possession using historical private key", async () => {
    const f = await authorized();

    await expect(f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge, {
        signingKey: f.historical.keys.privateKey,
      }),
    )).rejects.toThrow();
  });

  it("rejects possession replay", async () => {
    const f = await authorized();
    const response = assertion(
      f.replacement, f.possession.options.challenge,
    );

    await f.possession.confirmPossession(response);

    await expect(f.possession.confirmPossession(response))
      .rejects.toThrow("POSSESSION_CONSUMED");
  });

  it("rejects enrollment challenge reused for possession", async () => {
    const f = await authorized();

    await expect(f.possession.confirmPossession(
      assertion(f.replacement, f.ceremony.options.challenge),
    )).rejects.toThrow();
  });

  it("preserves zero-counter authenticator support", async () => {
    const f = await authorized();

    const result = await f.possession.confirmPossession(
      assertion(f.replacement, f.possession.options.challenge, {
        counter: 0,
      }),
    );

    expect(result.verifiedCounter).toBe(0);
  });
});


// WB69_INTEGRATED_BOUNDARY
// Cryptographic ceremony remains real. Only the database transport
// and authorization staging are mocked for boundary qualification.

vi.mock("../../lib/foundation/owner-recovery-trust", () => ({
  stageOwnerRecoveryAuthorization: async (tx, ...args) =>
    tx.recordStage(...args),
}));

function recoveryBoundaryFixture(keyHash) {
  const observations = {
    transactions: 0,
    staged: [],
    mutations: [],
    rollbacks: 0,
    roleTransitions: [],
  };

  const tx = {
    recordStage(...args) {
      observations.staged.push(args);
    },
    async $queryRaw(strings) {
      const sql = strings.join("");

      if (sql.includes("true AS admitted")) {
        return [{ admitted: true }];
      }

      return sql.includes('AS "keyHash"')
        ? [{ keyHash }]
        : [];
    },
    async $executeRawUnsafe(sql) {
      observations.roleTransitions.push(sql);
      return 0;
    },
    async $executeRaw(strings, ...args) {
      observations.mutations.push({
        sql: strings.join(""),
        args,
      });
      return 1;
    },
  };

  const db = {
    async $transaction(callback, options) {
      observations.transactions++;
      expect(options.isolationLevel).toBe("Serializable");
      try {
        const value = await callback(tx);
        throw new Error(`Unexpected committable result: ${value}`);
      } catch (error) {
        observations.rollbacks++;
        expect(error.message)
          .toBe("RECOVERY_MUTATION_ENFORCEMENT_PENDING");
        throw error;
      }
    },
  };

  return { db, observations };
}

async function beginEnrollmentFirstRecovery(...args) {
  const ceremony = await originalEnrollmentFirstRecovery(...args);

  return Object.freeze({
    ...ceremony,
    async confirmEnrollment(...enrollmentArgs) {
      const enrollment =
        await ceremony.confirmEnrollment(...enrollmentArgs);

      return Object.freeze({
        ...enrollment,
        async confirmAuthorization(...authorizationArgs) {
          const possession =
            await enrollment.confirmAuthorization(...authorizationArgs);

          return Object.freeze({
            ...possession,
            async confirmPossession(...possessionArgs) {
              const evidence =
                await possession.confirmPossession(...possessionArgs);

              const { db, observations } =
                recoveryBoundaryFixture(
                  evidence.historicalPublicKeySha256,
                );

              const forged = await qualifyCredentialRecoveryMutation(
                db, enrollment.expected, structuredClone(evidence),
              );

              expect(forged.status).toBe("REJECTED");
              expect(observations.transactions).toBe(0);

              const result = await qualifyCredentialRecoveryMutation(
                db, enrollment.expected, evidence,
              );

              expect(result.status)
                .toBe("TRANSACTION_UNCONFIRMED");
              expect(result.automaticRetryAllowed).toBe(false);
              expect(result.authorityConferred).toBe(false);
              expect(observations.transactions).toBe(1);
              expect(observations.staged).toHaveLength(1);
              expect(observations.mutations).toHaveLength(1);
              expect(observations.rollbacks).toBe(1);

              expect(observations.roleTransitions).toEqual([
                "SET LOCAL SESSION AUTHORIZATION a4_lab_verifier",
                "RESET SESSION AUTHORIZATION",
              ]);

              expect(observations.mutations[0].sql)
                .toContain("execute_owner_recovery_credential_mutation");

              expect(observations.mutations[0].args).toEqual([
                evidence.tenantId,
                evidence.authorizationId,
                evidence.credentialId,
                Buffer.from(evidence.publicKeyBase64url, "base64url"),
                BigInt(evidence.verifiedCounter),
              ]);

              const replay = await qualifyCredentialRecoveryMutation(
                db, enrollment.expected, evidence,
              );

              expect(replay.status).toBe("REJECTED");
              expect(observations.transactions).toBe(1);

              return evidence;
            },
          });
        },
      });
    },
  });
}

it("WB69 rejects forged recovery evidence without database acquisition", async () => {
  const { db, observations } = recoveryBoundaryFixture("");

  const result = await qualifyCredentialRecoveryMutation(
    db, { operation: "REPLACE_CREDENTIAL" }, {},
  );

  expect(result.status).toBe("REJECTED");
  expect(observations.transactions).toBe(0);
});

it("WB69 denies permission execution with credential replacement material", async () => {
  const { db, observations } = recoveryBoundaryFixture("");

  const invalid = {
    operation: "RESTORE_PERMISSION_MANAGE",
    replacementFingerprint: "a".repeat(64),
  };

  const result = await qualifyPermissionRecoveryMutation(
    db, invalid, invalid, new Uint8Array(64),
  );

  expect(result.status).toBe("REJECTED");
  expect(observations.transactions).toBe(0);
});
