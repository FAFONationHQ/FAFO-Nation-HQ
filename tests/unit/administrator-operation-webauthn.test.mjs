import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/foundation/founder-webauthn.ts", () => ({
  founderAuthenticationOptions: vi.fn(),
  verifyFounderAuthentication: vi.fn(),
}));

import {
  founderAuthenticationOptions,
  verifyFounderAuthentication,
} from "../../lib/foundation/founder-webauthn.ts";

import {
  createAdministratorOperationChallenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";

import {
  createAdministratorWebAuthnOptions as options,
  verifyAdministratorOperationAssertion as verify,
  verifyProtectedAdministratorAssertion,
  issueProtectedAdministratorProof,
} from "../../lib/foundation/administrator-operation-webauthn.ts";

function fixture() {
  const scope = {
    tenantId: "fafo-nation",
    memberId: "founder-member",
    membershipId: "founder-membership",
    identityId: "founder-identity",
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

  const publicKey = Uint8Array.from([11, 22, 33, 44]);

  const anchor = {
    ...scope,
    credentialId: "credential_test",
    publicKeySha256: createHash("sha256")
      .update(publicKey).digest("hex"),
    version: 0,
    revokedAt: null,
  };

  const credential = {
    ...scope,
    id: anchor.credentialId,
    publicKey,
    revokedAt: null,
  };

  const binding = createAdministratorOperationChallenge(
    operation, administrator, anchor, credential,
  );

  return {
    operation,
    administrator,
    anchor,
    credential,
    binding,
    trustedCounter: 4,
  };
}

const response = { id: "credential_test" };

describe("Administrator WebAuthn integration adapter", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    founderAuthenticationOptions.mockResolvedValue({
      challenge: "generic-challenge",
      rpId: "www.fafonationhq.com",
      userVerification: "required",
      timeout: 120000,
      allowCredentials: [{ id: response.id }],
    });

    verifyFounderAuthentication.mockResolvedValue(5);
  });

  it("reuses existing options and substitutes the exact challenge", async () => {
    const context = fixture();
    const result = await options(context);

    expect(founderAuthenticationOptions).toHaveBeenCalledWith([
      context.anchor.credentialId,
    ]);

    expect(result.challenge).toBe(context.binding.challenge);
    expect(result.userVerification).toBe("required");
    expect(result.rpId).toBe("www.fafonationhq.com");
  });

  it("passes the exact independently anchored key and counter", async () => {
    const context = fixture();
    const result = await verify(context, response);

    expect(verifyFounderAuthentication).toHaveBeenCalledWith(
      response,
      context.binding.challenge,
      {
        id: context.anchor.credentialId,
        publicKey: context.credential.publicKey,
        counter: context.trustedCounter,
      },
    );

    expect(result.status).toBe("ASSERTION_VERIFIED");
    expect(result.previousCounter).toBe(4);
    expect(result.newCounter).toBe(5);
    expect(result.operationFingerprint).toBe(
      context.binding.operationFingerprint,
    );
  });

  it("rejects operation substitution before cryptographic verification", async () => {
    const context = fixture();
    context.operation.permission = "media.publish";

    await expect(verify(context, response)).rejects.toThrow();
    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects session substitution", async () => {
    const context = fixture();
    context.administrator.session.sessionId = "sess_other";

    await expect(verify(context, response)).rejects.toThrow();
    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects challenge substitution", async () => {
    const context = fixture();
    context.binding = {
      ...context.binding,
      challenge: "a".repeat(43),
    };

    await expect(options(context)).rejects.toThrow();
    await expect(verify(context, response)).rejects.toThrow();

    expect(founderAuthenticationOptions).not.toHaveBeenCalled();
    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects public key substitution", async () => {
    const context = fixture();
    context.credential.publicKey = Uint8Array.from([1, 2]);

    await expect(verify(context, response)).rejects.toThrow();
    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects anchor version substitution", async () => {
    const context = fixture();
    context.anchor.version = 1;

    await expect(verify(context, response)).rejects.toThrow();
  });

  it("rejects revoked anchors", async () => {
    const context = fixture();
    context.anchor.revokedAt = "2026-12-14T12:00:04.000Z";

    await expect(verify(context, response)).rejects.toThrow();
  });

  it("rejects a mismatched response credential", async () => {
    await expect(verify(fixture(), {
      id: "other_credential",
    })).rejects.toThrow();

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("propagates signature verification failure", async () => {
    verifyFounderAuthentication.mockRejectedValue(
      new Error("AUTHENTICATION_DENIED"),
    );

    await expect(verify(fixture(), response)).rejects.toThrow();
  });

  it.each([-1, -0, 1.5, Infinity, NaN, 4294967296])(
    "rejects invalid trusted counter %s",
    async trustedCounter => {
      const context = { ...fixture(), trustedCounter };

      await expect(verify(context, response)).rejects.toThrow();
      expect(verifyFounderAuthentication).not.toHaveBeenCalled();
    },
  );

  it.each([0, 3, 4, -1, NaN, 4294967296])(
    "rejects invalid or non-advancing counter %s",
    async counter => {
      verifyFounderAuthentication.mockResolvedValue(counter);

      await expect(verify(fixture(), response)).rejects.toThrow();
    },
  );

  it("permits verified zero-counter authenticators without claiming replay protection", async () => {
    verifyFounderAuthentication.mockResolvedValue(0);

    const result = await verify(
      { ...fixture(), trustedCounter: 0 },
      response,
    );

    expect(result.newCounter).toBe(0);
    expect(result.status).toBe("ASSERTION_VERIFIED");
    expect(result).not.toHaveProperty("authorized");
    expect(result).not.toHaveProperty("proof");
  });

  it("retains a detached credential snapshot during verification", async () => {
    const context = fixture();

    verifyFounderAuthentication.mockImplementation(
      async (_response, _challenge, credential) => {
        context.credential.publicKey.fill(0);

        expect(credential.publicKey).toEqual(
          Uint8Array.from([11, 22, 33, 44]),
        );

        return 5;
      },
    );

    const result = await verify(context, response);
    expect(Object.isFrozen(result)).toBe(true);
  });
});


import {
  deriveAdministratorContextSnapshot,
} from "../../lib/foundation/administrator-context-binding.ts";

import { afterEach } from "vitest";

describe("protected assertion verification composition", () => {
  const start = "2026-12-14T12:00:04.000Z";
  const expiry = "2026-12-14T12:00:25.000Z";

  let clock;

  beforeEach(() => {
    vi.resetAllMocks();

    clock = vi.spyOn(Date, "now")
      .mockReturnValue(Date.parse(start));

    verifyFounderAuthentication.mockResolvedValue(5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function protectedFixture() {
    const original = fixture();

    const protectedContext = {
      retained: deriveAdministratorContextSnapshot(
        original.operation,
        original.administrator,
      ),
      binding: original.binding,
      lifetime: {
        issuedAt: start,
        expiresAt: expiry,
      },
      consumedAt: null,
      trustedCounter: original.trustedCounter,
    };

    const current = {
      anchor: original.anchor,
      credential: original.credential,
      trustedCounter: original.trustedCounter,
    };

    function freshEvidence() {
      const fresh = structuredClone(original.administrator);
      const now = new Date(Date.now()).toISOString();

      fresh.evaluatedAt = now;
      fresh.session.verifiedAt = now;
      fresh.session.binding.evaluatedAt = now;
      fresh.grant.binding.evaluatedAt = now;

      fresh.session.verificationReference =
        "fresh-verification-reference";

      fresh.session.binding.credentialFingerprint =
        "b".repeat(64);

      return fresh;
    }

    const resolver = vi.fn(async () => freshEvidence());

    return {
      original,
      protectedContext,
      current,
      resolver,
      freshEvidence,
    };
  }

  function execute(candidate) {
    return verifyProtectedAdministratorAssertion(
      candidate.protectedContext,
      candidate.current,
      response,
      candidate.resolver,
    );
  }

  it("composes the existing verifier and subsequent fresh evidence", async () => {
    const candidate = protectedFixture();

    const result = await execute(candidate);

    expect(result.status).toBe("PROTECTED_ASSERTION_VERIFIED");
    expect(result.assertion.newCounter).toBe(5);
    expect(result.assertion.previousCounter).toBe(4);

    expect(result.operationCanonical)
      .toBe(candidate.protectedContext.retained.operationCanonical);

    expect(result.contextFingerprint)
      .toBe(candidate.protectedContext.retained.contextFingerprint);

    expect(verifyFounderAuthentication).toHaveBeenCalledTimes(1);
    expect(candidate.resolver).toHaveBeenCalledTimes(1);

    expect(
      verifyFounderAuthentication.mock.invocationCallOrder[0],
    ).toBeLessThan(
      candidate.resolver.mock.invocationCallOrder[0],
    );

    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toHaveProperty("proof");
    expect(result).not.toHaveProperty("secret");
  });

  it("rejects expired challenges before signature verification", async () => {
    const candidate = protectedFixture();

    clock.mockReturnValue(Date.parse(expiry));

    await expect(execute(candidate))
      .rejects.toThrow("PROTECTED_CHALLENGE_NOT_FRESH");

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
    expect(candidate.resolver).not.toHaveBeenCalled();
  });

  it("rejects previously consumed challenges", async () => {
    const candidate = protectedFixture();

    candidate.protectedContext.consumedAt = start;

    await expect(execute(candidate))
      .rejects.toThrow("PROTECTED_CHALLENGE_ALREADY_CONSUMED");

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects changed independent counter state", async () => {
    const candidate = protectedFixture();

    candidate.current.trustedCounter = 5;

    await expect(execute(candidate))
      .rejects.toThrow("PROTECTED_COUNTER_MISMATCH");

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("rejects corrupted original retained context", async () => {
    const candidate = protectedFixture();

    candidate.protectedContext.retained = {
      ...candidate.protectedContext.retained,
      contextFingerprint: "c".repeat(64),
    };

    await expect(execute(candidate)).rejects.toThrow();

    expect(verifyFounderAuthentication).not.toHaveBeenCalled();
  });

  it("does not obtain fresh authority after a failed assertion", async () => {
    const candidate = protectedFixture();

    verifyFounderAuthentication.mockRejectedValue(
      new Error("SYNTHETIC_SIGNATURE_REJECTED"),
    );

    await expect(execute(candidate))
      .rejects.toThrow("SYNTHETIC_SIGNATURE_REJECTED");

    expect(candidate.resolver).not.toHaveBeenCalled();
  });

  it("rejects substituted fresh session evidence", async () => {
    const candidate = protectedFixture();

    candidate.resolver.mockImplementation(async () => {
      const fresh = candidate.freshEvidence();

      fresh.session.sessionId = "another-session";

      return fresh;
    });

    await expect(execute(candidate))
      .rejects.toThrow("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");
  });

  it("rejects cached pre-assertion evidence", async () => {
    const candidate = protectedFixture();

    candidate.resolver.mockResolvedValue(
      candidate.original.administrator,
    );

    await expect(execute(candidate))
      .rejects.toThrow("POST_ASSERTION_REVALIDATION_REQUIRED");
  });

  it("rejects expiry during cryptographic verification", async () => {
    const candidate = protectedFixture();

    verifyFounderAuthentication.mockImplementation(async () => {
      clock.mockReturnValue(Date.parse(expiry));
      return 5;
    });

    await expect(execute(candidate))
      .rejects.toThrow("PROTECTED_CHALLENGE_NOT_FRESH");

    expect(candidate.resolver).not.toHaveBeenCalled();
  });

  it("rejects expiry during fresh authority resolution", async () => {
    const candidate = protectedFixture();

    candidate.resolver.mockImplementation(async () => {
      clock.mockReturnValue(Date.parse(expiry));
      return candidate.freshEvidence();
    });

    await expect(execute(candidate))
      .rejects.toThrow("PROTECTED_CHALLENGE_NOT_FRESH");
  });

  it("fails closed when live authority is unavailable", async () => {
    const candidate = protectedFixture();

    candidate.resolver.mockResolvedValue(null);

    await expect(execute(candidate))
      .rejects.toThrow("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");
  });



  function issuanceFixture() {
    const candidate = protectedFixture();

    const persist = vi.fn(async (request) => ({
      proofId: request.proofId,
      issuedAt: new Date(Date.now()).toISOString(),
      expiresAt: request.freshUntil,
    }));

    function issue() {
      return issueProtectedAdministratorProof(
        candidate.protectedContext,
        candidate.current,
        response,
        candidate.resolver,
        persist,
      );
    }

    return { candidate, persist, issue };
  }

  it("persists only the digest of a new random proof secret", async () => {
    const { candidate, persist, issue } = issuanceFixture();

    const result = await issue();

    expect(result.status).toBe("PROOF_PERSISTED");
    expect(result.proofId).toMatch(/^[a-f0-9]{64}$/);
    expect(result.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(persist).toHaveBeenCalledTimes(1);

    const request = persist.mock.calls[0][0];

    expect(request.proofId).toBe(result.proofId);

    expect(request.secretDigest).toBe(
      createHash("sha256")
        .update(result.secret, "utf8")
        .digest("hex"),
    );

    expect(request.challenge)
      .toBe(candidate.protectedContext.binding.challenge);

    expect(request.operationFingerprint)
      .toBe(candidate.protectedContext.binding.operationFingerprint);

    expect(request.contextFingerprint)
      .toBe(candidate.protectedContext.binding.contextFingerprint);

    expect(request.previousCounter).toBe(4);
    expect(request.newCounter).toBe(5);

    expect(request).not.toHaveProperty("secret");
    expect(request).not.toHaveProperty("credential");

    expect(JSON.stringify(request))
      .not.toContain(result.secret);

    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("generates distinct proof identifiers and secrets", async () => {
    const first = await issuanceFixture().issue();
    const second = await issuanceFixture().issue();

    expect(first.proofId).not.toBe(second.proofId);
    expect(first.secret).not.toBe(second.secret);
  });

  it("retains a stricter newly verified authority deadline", async () => {
    const { candidate, persist, issue } = issuanceFixture();

    const shorter = "2026-12-14T12:00:09.000Z";

    candidate.resolver.mockImplementation(async () => {
      const fresh = candidate.freshEvidence();

      fresh.session.freshUntil = shorter;

      return fresh;
    });

    const result = await issue();

    expect(persist.mock.calls[0][0].freshUntil)
      .toBe(shorter);

    expect(result.expiresAt).toBe(shorter);
  });

  it("rejects cached session verification with refreshed binding times", async () => {
    const { candidate, persist, issue } = issuanceFixture();

    candidate.resolver.mockImplementation(async () => {
      const fresh = candidate.freshEvidence();

      fresh.session.verifiedAt =
        candidate.original.administrator.session.verifiedAt;

      return fresh;
    });

    await expect(issue()).rejects.toThrow();

    expect(persist).not.toHaveBeenCalled();
  });

  it("does not attempt persistence after signature rejection", async () => {
    const { persist, issue } = issuanceFixture();

    verifyFounderAuthentication.mockRejectedValue(
      new Error("SYNTHETIC_SIGNATURE_REJECTED"),
    );

    await expect(issue())
      .rejects.toThrow("SYNTHETIC_SIGNATURE_REJECTED");

    expect(persist).not.toHaveBeenCalled();
  });

  it("does not attempt persistence after fresh authority rejection", async () => {
    const { candidate, persist, issue } = issuanceFixture();

    candidate.resolver.mockResolvedValue(null);

    await expect(issue())
      .rejects.toThrow("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");

    expect(persist).not.toHaveBeenCalled();
  });

  it("does not retry uncertain persistence or release a secret", async () => {
    const { persist, issue } = issuanceFixture();

    persist.mockRejectedValue(
      new Error("SYNTHETIC_UNCERTAIN_COMMIT"),
    );

    await expect(issue())
      .rejects.toThrow("PROOF_PERSISTENCE_NOT_CONFIRMED");

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("rejects a receipt for a substituted proof identifier", async () => {
    const { persist, issue } = issuanceFixture();

    persist.mockImplementation(async (request) => ({
      proofId: "f".repeat(64),
      issuedAt: start,
      expiresAt: request.freshUntil,
    }));

    await expect(issue())
      .rejects.toThrow("INVALID_PROOF_PERSISTENCE_RECEIPT");

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("rejects a receipt extending the verified authority deadline", async () => {
    const { persist, issue } = issuanceFixture();

    persist.mockImplementation(async (request) => ({
      proofId: request.proofId,
      issuedAt: start,
      expiresAt: "2026-12-14T12:00:26.000Z",
    }));

    await expect(issue())
      .rejects.toThrow("INVALID_OR_EXPIRED_PROOF_RECEIPT");

    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("does not release a secret if the receipt arrives after expiry", async () => {
    const { persist, issue } = issuanceFixture();

    persist.mockImplementation(async (request) => {
      clock.mockReturnValue(Date.parse(expiry));

      return {
        proofId: request.proofId,
        issuedAt: start,
        expiresAt: request.freshUntil,
      };
    });

    await expect(issue())
      .rejects.toThrow("INVALID_OR_EXPIRED_PROOF_RECEIPT");

    expect(persist).toHaveBeenCalledTimes(1);
  });
});
