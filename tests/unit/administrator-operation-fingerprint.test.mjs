import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  deriveAdministratorOperationFingerprint as derive,
} from "../../lib/foundation/administrator-operation-fingerprint.ts";

const operation = Object.freeze({
  tenantId: "fafo-nation",
  memberId: "member-1",
  membershipId: "membership-1",
  permission: "catalog.operate",
  grantId: "grant-1",
  operationId: "operation-1",
  action: "ISSUE",
  expectedVersion: null,
});

describe("Exact administrator operation fingerprint", () => {
  it("produces a deterministic SHA-256 fingerprint", () => {
    const result = derive(operation);
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(derive(operation)).toEqual(result);
  });

  it("preserves the versioned canonical field contract", () => {
    const canonical =
      '["nrdc-administrator-operation-v1","fafo-nation","member-1","membership-1","catalog.operate","grant-1","operation-1","ISSUE",null]';

    expect(derive(operation).fingerprint).toBe(
      createHash("sha256").update(canonical, "utf8").digest("hex"),
    );
  });

  it("is independent of input property order", () => {
    const reversed = Object.fromEntries(
      Object.entries(operation).reverse(),
    );

    expect(derive(reversed)).toEqual(derive(operation));
  });

  it.each([
    ["tenantId", "another-tenant"],
    ["memberId", "member-2"],
    ["membershipId", "membership-2"],
    ["permission", "media.publish"],
    ["grantId", "grant-2"],
    ["operationId", "operation-2"],
  ])("binds the exact %s", (field, value) => {
    expect(
      derive({ ...operation, [field]: value }).fingerprint,
    ).not.toBe(derive(operation).fingerprint);
  });

  it("distinguishes issuance from revocation", () => {
    const revoked = derive({
      ...operation,
      action: "REVOKE",
      expectedVersion: 0,
    });

    expect(revoked.fingerprint).not.toBe(
      derive(operation).fingerprint,
    );
  });

  it.each(["permission.manage", "system.administer"])(
    "rejects protected permission %s",
    permission => {
      expect(() => derive({ ...operation, permission })).toThrow();
    },
  );

  it("rejects invalid issuance versions", () => {
    expect(() =>
      derive({ ...operation, expectedVersion: 0 }),
    ).toThrow();
  });

  it("rejects invalid revocation versions", () => {
    expect(() =>
      derive({ ...operation, action: "REVOKE", expectedVersion: null }),
    ).toThrow();
  });

  it("rejects negative zero", () => {
    expect(() =>
      derive({ ...operation, action: "REVOKE", expectedVersion: -0 }),
    ).toThrow();
  });

  it("rejects caller-supplied authority claims", () => {
    expect(() =>
      derive({ ...operation, authorized: true }),
    ).toThrow();
  });

  it("rejects caller-supplied fingerprints", () => {
    expect(() =>
      derive({ ...operation, fingerprint: "forged" }),
    ).toThrow();
  });

  it("rejects accessor properties without evaluating them", () => {
    let invoked = false;
    const supplied = { ...operation };

    Object.defineProperty(supplied, "permission", {
      enumerable: true,
      get() {
        invoked = true;
        return "catalog.operate";
      },
    });

    expect(() => derive(supplied)).toThrow();
    expect(invoked).toBe(false);
  });

  it("returns immutable non-authoritative evidence", () => {
    const result = derive(operation);

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.operation)).toBe(true);
    expect(Object.keys(result).sort()).toEqual([
      "fingerprint",
      "operation",
    ]);
  });
});