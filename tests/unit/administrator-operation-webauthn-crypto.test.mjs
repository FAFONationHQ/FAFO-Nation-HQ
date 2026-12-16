import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createAdministratorOperationChallenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";

import {
  createAdministratorWebAuthnOptions,
  verifyAdministratorOperationAssertion as verify,
} from "../../lib/foundation/administrator-operation-webauthn.ts";

const origin = "https://www.fafonationhq.com";
const rpId = "www.fafonationhq.com";

const sha256 = value =>
  createHash("sha256").update(value).digest();

// Real ES256 signatures using disposable software-generated keys.
// No production credentials, mocked verifier or physical device.
function fixture() {
  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const jwk = keys.publicKey.export({ format: "jwk" });

  // COSE EC2 public key: ES256, P-256, x and y coordinates.
  const publicKey = Uint8Array.from(Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26,
      0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y, "base64url"),
  ]));

  const scope = {
    tenantId: "fafo-nation",
    identityId: "founder-identity",
    memberId: "founder-member",
    membershipId: "founder-membership",
  };

  const operation = {
    tenantId: scope.tenantId,
    memberId: "target-member",
    membershipId: "target-membership",
    permission: "catalog.operate",
    grantId: "target-grant",
    operationId: "operation-1",
    action: "ISSUE",
    expectedVersion: null,
  };

  const administrator = {
    ...scope,
    permission: "permission.manage",
    evaluatedAt: "2026-12-14T12:00:03.000Z",
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "user_test",
      sessionId: "sess_test",
      authorityId: "session-authority",
      authorityVersion: 1,
      verificationReference: "verification-1",
      authenticatedAt: "2026-12-14T12:00:00.000Z",
      verifiedAt: "2026-12-14T12:00:01.000Z",
      freshUntil: "2026-12-14T12:00:25.000Z",
      binding: {
        credentialFingerprint: "a".repeat(64),
        evaluatedAt: "2026-12-14T12:00:01.000Z",
      },
    },
    grant: {
      status: "GRANTED",
      authorityId: "permission-authority",
      authorityVersion: 1,
      grantId: "administrator-grant",
      grantVersion: 0,
      effectiveAt: "2026-12-13T12:00:00.000Z",
      freshUntil: "2026-12-14T12:00:25.000Z",
      binding: {
        tenantId: scope.tenantId,
        memberId: scope.memberId,
        membershipId: scope.membershipId,
        permission: "permission.manage",
        evaluatedAt: "2026-12-14T12:00:02.000Z",
      },
    },
  };

  const id = randomBytes(32).toString("base64url");

  const anchor = {
    ...scope,
    credentialId: id,
    publicKeySha256: sha256(publicKey).toString("hex"),
    version: 0,
    revokedAt: null,
  };

  const credential = {
    ...scope,
    id,
    publicKey,
    revokedAt: null,
  };

  const binding = createAdministratorOperationChallenge(
    operation, administrator, anchor, credential,
  );

  return {
    keys,
    context: {
      operation,
      administrator,
      anchor,
      credential,
      binding,
      trustedCounter: 4,
    },
  };
}

function assertion(f, overrides = {}) {
  const {
    challenge = f.context.binding.challenge,
    responseOrigin = origin,
    relyingParty = rpId,
    flags = 0x05,
    counter = 5,
    signingKey = f.keys.privateKey,
    type = "webauthn.get",
  } = overrides;

  const clientData = Buffer.from(JSON.stringify({
    type,
    challenge,
    origin: responseOrigin,
    crossOrigin: false,
  }), "utf8");

  const authenticatorData = Buffer.alloc(37);

  sha256(relyingParty).copy(authenticatorData, 0);
  authenticatorData[32] = flags;
  authenticatorData.writeUInt32BE(counter, 33);

  const signature = sign(
    "sha256",
    Buffer.concat([
      authenticatorData,
      sha256(clientData),
    ]),
    signingKey,
  );

  return {
    id: f.context.credential.id,
    rawId: f.context.credential.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: clientData.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
}

describe("Unmocked administrator WebAuthn cryptography", () => {
  it("produces real options for the bound challenge", async () => {
    const f = fixture();

    const options = await createAdministratorWebAuthnOptions(
      f.context,
    );

    expect(options.challenge).toBe(f.context.binding.challenge);
    expect(options.rpId).toBe(rpId);
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials[0].id).toBe(
      f.context.credential.id,
    );
  });

  it("verifies a valid ES256 assertion", async () => {
    const f = fixture();
    const result = await verify(f.context, assertion(f));

    expect(result.status).toBe("ASSERTION_VERIFIED");
    expect(result.previousCounter).toBe(4);
    expect(result.newCounter).toBe(5);
    expect(result.challenge).toBe(f.context.binding.challenge);
    expect(result).not.toHaveProperty("authorized");
    expect(result).not.toHaveProperty("proof");
  });

  it("rejects a valid signature for a different challenge", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      challenge: randomBytes(32).toString("base64url"),
    }))).rejects.toThrow();
  });

  it("rejects a signed assertion for an altered operation", async () => {
    const f = fixture();
    const response = assertion(f);

    f.context.operation.permission = "media.publish";

    f.context.binding = createAdministratorOperationChallenge(
      f.context.operation,
      f.context.administrator,
      f.context.anchor,
      f.context.credential,
    );

    await expect(verify(f.context, response)).rejects.toThrow();
  });

  it("rejects an incorrect signed origin", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      responseOrigin: "https://invalid.example",
    }))).rejects.toThrow();
  });

  it("rejects an incorrect relying-party hash", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      relyingParty: "invalid.example",
    }))).rejects.toThrow();
  });

  it("rejects missing user verification", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      flags: 0x01,
    }))).rejects.toThrow();
  });

  it("rejects missing user presence", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      flags: 0x04,
    }))).rejects.toThrow();
  });

  it("rejects a signature from an unrelated private key", async () => {
    const f = fixture();
    const other = fixture();

    await expect(verify(f.context, assertion(f, {
      signingKey: other.keys.privateKey,
    }))).rejects.toThrow();
  });

  it("rejects a corrupted signature", async () => {
    const f = fixture();
    const response = assertion(f);

    const signature = Buffer.from(
      response.response.signature,
      "base64url",
    );

    signature[signature.length - 1] ^= 1;

    response.response.signature =
      signature.toString("base64url");

    await expect(verify(f.context, response)).rejects.toThrow();
  });

  it("rejects the wrong client-data ceremony type", async () => {
    const f = fixture();

    await expect(verify(f.context, assertion(f, {
      type: "webauthn.create",
    }))).rejects.toThrow();
  });

  it.each([0, 3, 4])(
    "rejects a non-advancing signed counter %s",
    async counter => {
      const f = fixture();

      await expect(verify(f.context, assertion(f, {
        counter,
      }))).rejects.toThrow();
    },
  );

  it("verifies a zero-counter assertion without granting replay authority", async () => {
    const f = fixture();

    f.context.trustedCounter = 0;

    const result = await verify(f.context, assertion(f, {
      counter: 0,
    }));

    expect(result.newCounter).toBe(0);
    expect(result).not.toHaveProperty("authorized");
  });
});


import {
  generateKeyPairSync as d17GenerateKeyPair,
  randomBytes as d17RandomBytes,
  createHash as d17CreateHash,
  sign as d17Sign,
} from "node:crypto";

import {
  describe as d17Describe,
  it as d17It,
  expect as d17Expect,
} from "vitest";

import {
  deriveAdministratorContextSnapshot as d17Snapshot,
} from "../../lib/foundation/administrator-context-binding.ts";

import {
  deriveAdministratorOperationChallenge as d17Challenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";

import {
  verifyProtectedAdministratorAssertion as d17Verify,
} from "../../lib/foundation/administrator-operation-webauthn.ts";

d17Describe("protected cryptographic composition", () => {
  const hash = (value) =>
    d17CreateHash("sha256").update(value).digest("hex");

const operation = Object.freeze({
  tenantId: "fafo-nation",
  memberId: "lab-target",
  membershipId: "lab-target-membership",
  permission: "catalog.operate",
  grantId: "lab-target-grant",
  operationId: "lab-operation",
  action: "ISSUE",
  expectedVersion: null,
});

const observed = "2026-12-14T12:00:00.000Z";
const earlier = "2026-12-14T11:59:55.000Z";
const freshUntil = "2026-12-14T12:00:25.000Z";

function administratorFixture() {
  return {
    tenantId: "fafo-nation",
    identityId: "lab-identity",
    memberId: "lab-member",
    membershipId: "lab-membership",
    permission: "permission.manage",
    evaluatedAt: observed,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "user_eng02_lab",
      sessionId: "lab-session",
      authorityId: "lab-session-authority",
      authorityVersion: 1,
      verificationReference: "lab-verification",
      authenticatedAt: observed,
      verifiedAt: observed,
      freshUntil,
      binding: {
        credentialFingerprint: hash("synthetic-session-evidence"),
        evaluatedAt: observed,
      },
    },
    grant: {
      status: "GRANTED",
      authorityId: "lab-permission-authority",
      authorityVersion: 1,
      grantId: "lab-administrator-grant",
      grantVersion: 0,
      effectiveAt: earlier,
      freshUntil,
      binding: {
        tenantId: "fafo-nation",
        memberId: "lab-member",
        membershipId: "lab-membership",
        permission: "permission.manage",
        evaluatedAt: observed,
      },
    },
  };
}



  function cryptoFixture(ageMilliseconds = 0) {
    const now = Date.now() - ageMilliseconds;

    const evaluatedAt = new Date(now - 1000).toISOString();
    const effectiveAt = new Date(now - 6000).toISOString();
    const issuedAt = new Date(now - 500).toISOString();
    const expiresAt = new Date(now + 20000).toISOString();

    const admin = administratorFixture();

    admin.evaluatedAt = evaluatedAt;
    admin.session.authenticatedAt = evaluatedAt;
    admin.session.verifiedAt = evaluatedAt;
    admin.session.binding.evaluatedAt = evaluatedAt;
    admin.session.freshUntil = expiresAt;

    admin.grant.effectiveAt = effectiveAt;
    admin.grant.binding.evaluatedAt = evaluatedAt;
    admin.grant.freshUntil = expiresAt;

    // Temporary software-generated P-256 key pair.
    // No physical authenticator or production credential is used.
    const keys = d17GenerateKeyPair("ec", {
      namedCurve: "prime256v1",
    });

    const jwk = keys.publicKey.export({ format: "jwk" });

    // COSE EC2 public key:
    // kty=EC2, alg=ES256, crv=P-256, x, y.
    const publicKey = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y, "base64url"),
    ]);

    const credentialId = d17RandomBytes(32).toString("base64url");

    const scope = {
      tenantId: admin.tenantId,
      identityId: admin.identityId,
      memberId: admin.memberId,
      membershipId: admin.membershipId,
    };

    const anchor = {
      ...scope,
      credentialId,
      publicKeySha256: hash(publicKey),
      version: 0,
      revokedAt: null,
    };

    const credential = {
      ...scope,
      id: credentialId,
      publicKey: new Uint8Array(publicKey),
      revokedAt: null,
    };

    const retained = d17Snapshot(operation, admin);

    const binding = d17Challenge(
      operation,
      admin,
      anchor,
      credential,
      d17RandomBytes(32).toString("hex"),
    );

    const protectedContext = {
      retained,
      binding,
      lifetime: { issuedAt, expiresAt },
      consumedAt: null,
      trustedCounter: 4,
    };

    const current = {
      anchor,
      credential,
      trustedCounter: 4,
    };

    function signedAssertion(challenge = binding.challenge) {
      const clientData = Buffer.from(JSON.stringify({
        type: "webauthn.get",
        challenge,
        origin: "https://www.fafonationhq.com",
        crossOrigin: false,
      }), "utf8");

      const authenticatorData = Buffer.alloc(37);

      d17CreateHash("sha256")
        .update("www.fafonationhq.com")
        .digest()
        .copy(authenticatorData, 0);

      // User presence and user verification.
      authenticatorData[32] = 0x05;

      authenticatorData.writeUInt32BE(5, 33);

      const signedBytes = Buffer.concat([
        authenticatorData,
        d17CreateHash("sha256").update(clientData).digest(),
      ]);

      const signature = d17Sign(
        "sha256",
        signedBytes,
        keys.privateKey,
      );

      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString("base64url"),
          authenticatorData: authenticatorData.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    }

    let freshCalls = 0;

    async function freshEvidence() {
      freshCalls += 1;

      const fresh = structuredClone(admin);
      const currentTime = new Date().toISOString();

      fresh.evaluatedAt = currentTime;
      fresh.session.verifiedAt = currentTime;
      fresh.session.binding.evaluatedAt = currentTime;
      fresh.grant.binding.evaluatedAt = currentTime;

      fresh.session.binding.credentialFingerprint =
        hash("new-synthetic-evidence");

      fresh.session.verificationReference =
        "fresh-verification";

      return fresh;
    }

    function execute(
      response = signedAssertion(),
      resolver = freshEvidence,
    ) {
      return d17Verify(
        protectedContext,
        current,
        response,
        resolver,
      );
    }

    return {
      admin,
      protectedContext,
      current,
      signedAssertion,
      freshEvidence,
      execute,
      freshCalls: () => freshCalls,
    };
  }

  d17It("accepts an actual operation-bound ES256 signature", async () => {
    const candidate = cryptoFixture();

    const result = await candidate.execute();

    d17Expect(result.status)
      .toBe("PROTECTED_ASSERTION_VERIFIED");

    d17Expect(result.assertion.previousCounter).toBe(4);
    d17Expect(result.assertion.newCounter).toBe(5);

    d17Expect(result.assertion.challenge)
      .toBe(candidate.protectedContext.binding.challenge);

    d17Expect(result.operationCanonical)
      .toBe(candidate.protectedContext.retained.operationCanonical);

    d17Expect(result.contextFingerprint)
      .toBe(candidate.protectedContext.retained.contextFingerprint);

    d17Expect(candidate.freshCalls()).toBe(1);
    d17Expect(result).not.toHaveProperty("proof");
    d17Expect(result).not.toHaveProperty("secret");
  });

  d17It("rejects an authentic signature for a different challenge", async () => {
    const candidate = cryptoFixture();

    const wrongChallenge =
      d17RandomBytes(32).toString("base64url");

    await d17Expect(candidate.execute(
      candidate.signedAssertion(wrongChallenge),
    )).rejects.toThrow();

    d17Expect(candidate.freshCalls()).toBe(0);
  });

  d17It("rejects a corrupted cryptographic signature", async () => {
    const candidate = cryptoFixture();

    const response = candidate.signedAssertion();

    const signature = Buffer.from(
      response.response.signature,
      "base64url",
    );

    signature[signature.length - 1] ^= 1;

    response.response.signature =
      signature.toString("base64url");

    await d17Expect(
      candidate.execute(response),
    ).rejects.toThrow();

    d17Expect(candidate.freshCalls()).toBe(0);
  });

  d17It("rejects a valid signature after original challenge expiry", async () => {
    const candidate = cryptoFixture(60000);

    await d17Expect(candidate.execute())
      .rejects.toThrow("PROTECTED_CHALLENGE_NOT_FRESH");

    d17Expect(candidate.freshCalls()).toBe(0);
  });

  d17It("rejects session substitution after genuine signature verification", async () => {
    const candidate = cryptoFixture();

    await d17Expect(candidate.execute(
      candidate.signedAssertion(),
      async () => {
        const fresh = await candidate.freshEvidence();

        fresh.session.sessionId = "substituted-session";

        return fresh;
      },
    )).rejects.toThrow("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");

    d17Expect(candidate.freshCalls()).toBe(1);
  });

  d17It("rejects cached authority after genuine signature verification", async () => {
    const candidate = cryptoFixture();

    await d17Expect(candidate.execute(
      candidate.signedAssertion(),
      async () => candidate.admin,
    )).rejects.toThrow("POST_ASSERTION_REVALIDATION_REQUIRED");
  });

  d17It("rejects a revoked independent credential anchor", async () => {
    const candidate = cryptoFixture();

    candidate.current.anchor.revokedAt =
      new Date().toISOString();

    await d17Expect(candidate.execute()).rejects.toThrow();

    d17Expect(candidate.freshCalls()).toBe(0);
  });
});
