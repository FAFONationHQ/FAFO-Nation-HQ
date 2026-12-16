import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  matchesAdministratorCredentialAnchor as matches,
} from "../../lib/foundation/administrator-credential-integrity.ts";

const scope = Object.freeze({
  tenantId: "fafo-nation",
  identityId: "founder-identity",
  memberId: "founder-member",
  membershipId: "founder-membership",
});

// Synthetic byte fixture only. Not a real WebAuthn key.
const key = Uint8Array.from([11, 22, 33, 44]);

const anchor = {
  ...scope,
  credentialId: "credential_test",
  publicKeySha256: createHash("sha256").update(key).digest("hex"),
  version: 0,
  revokedAt: null,
};

const credential = {
  ...scope,
  id: "credential_test",
  publicKey: key,
  revokedAt: null,
};

describe("Independent administrator credential integrity", () => {
  it("matches the exact independently supplied anchor", () => {
    expect(matches(scope, anchor, credential)).toBe(true);
  });

  it("rejects a missing anchor", () => {
    expect(matches(scope, null, credential)).toBe(false);
  });

  it("rejects a missing credential", () => {
    expect(matches(scope, anchor, null)).toBe(false);
  });

  it.each([
    "tenantId",
    "identityId",
    "memberId",
    "membershipId",
  ])("rejects mismatched anchor %s", field => {
    expect(matches(scope, {
      ...anchor,
      [field]: "substituted-value",
    }, credential)).toBe(false);
  });

  it.each([
    "tenantId",
    "identityId",
    "memberId",
    "membershipId",
  ])("rejects mismatched credential %s", field => {
    expect(matches(scope, anchor, {
      ...credential,
      [field]: "substituted-value",
    })).toBe(false);
  });

  it("rejects a consistently substituted foreign tenant", () => {
    const tenantId = "foreign-tenant";

    expect(matches(
      { ...scope, tenantId },
      { ...anchor, tenantId },
      { ...credential, tenantId },
    )).toBe(false);
  });

  it("rejects credential identity substitution", () => {
    expect(matches(scope, anchor, {
      ...credential,
      id: "different_credential",
    })).toBe(false);
  });

  it("rejects public key substitution", () => {
    expect(matches(scope, anchor, {
      ...credential,
      publicKey: Uint8Array.from([11, 22, 33, 45]),
    })).toBe(false);
  });

  it("rejects a revoked independent anchor", () => {
    expect(matches(scope, {
      ...anchor,
      revokedAt: "2026-12-14T12:00:00.000Z",
    }, credential)).toBe(false);
  });

  it("rejects a revoked device credential", () => {
    expect(matches(scope, anchor, {
      ...credential,
      revokedAt: "2026-12-14T12:00:00.000Z",
    })).toBe(false);
  });

  it.each([-1, -0, 1.5, Infinity, NaN])(
    "rejects invalid anchor version %s",
    version => {
      expect(matches(scope, {
        ...anchor,
        version,
      }, credential)).toBe(false);
    },
  );

  it.each(["", "invalid", "A".repeat(64), "a".repeat(65)])(
    "rejects malformed key digests",
    publicKeySha256 => {
      expect(matches(scope, {
        ...anchor,
        publicKeySha256,
      }, credential)).toBe(false);
    },
  );

  it("rejects empty public keys", () => {
    expect(matches(scope, anchor, {
      ...credential,
      publicKey: new Uint8Array(),
    })).toBe(false);
  });

  it("rejects oversized public keys", () => {
    expect(matches(scope, anchor, {
      ...credential,
      publicKey: new Uint8Array(8193),
    })).toBe(false);
  });

  it("rejects malformed credential identifiers", () => {
    expect(matches(
      scope,
      { ...anchor, credentialId: "invalid credential" },
      { ...credential, id: "invalid credential" },
    )).toBe(false);
  });

  it("rejects mutable authentication evidence without an anchor", () => {
    expect(matches(scope, null, {
      ...credential,
      verified: true,
      authorized: true,
    })).toBe(false);
  });

  it("returns only a comparison result, not authority", () => {
    expect(typeof matches(scope, anchor, credential)).toBe("boolean");
  });
});