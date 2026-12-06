import { describe, expect, it, vi } from "vitest";

import {
  lockAdministratorAuthority as lock,
} from "../../lib/foundation/administrator-authority-lock";

const policy = {
  maximumAuthenticationAgeMs: 60000,
  maximumSessionVerificationAgeMs: 30000,
  maximumPermissionEvaluationAgeMs: 30000,
};

function candidate() {
  const at = new Date(Date.now() - 100).toISOString();
  const expiry = new Date(Date.now() + 20000).toISOString();

  return {
    tenantId: "tenant-a",
    memberId: "admin-member",
    membershipId: "admin-membership",
    identityId: "admin-identity",
    permission: "permission.manage",
    evaluatedAt: at,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "synthetic",
      providerSubject: "admin-subject",
      authenticatedAt: at,
      verifiedAt: at,
      freshUntil: expiry,
      binding: {
        credentialFingerprint: "synthetic-fingerprint",
        evaluatedAt: at,
      },
    },
    grant: {
      status: "GRANTED",
      grantId: "admin-grant",
      grantVersion: 0,
      effectiveAt: at,
      freshUntil: expiry,
      binding: {
        tenantId: "tenant-a",
        memberId: "admin-member",
        membershipId: "admin-membership",
        permission: "permission.manage",
        evaluatedAt: at,
      },
    },
  };
}

const transaction = (rows = [{ id: "admin-grant" }]) => ({
  $queryRaw: vi.fn().mockResolvedValue(rows),
});

describe("transaction-bound administrator authority", () => {
  it("requires exact durable authority and locks all five rows", async () => {
    const tx = transaction();
    const evidence = candidate();

    const result = await lock(
      tx, evidence, "tenant-a", policy,
    );

    expect(result.status).toBe("DURABLE_AUTHORITY_LOCKED");
    expect(Object.isFrozen(result)).toBe(true);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);

    const [strings, ...values] = tx.$queryRaw.mock.calls[0];
    const sql = strings.join("?");

    expect(sql).toContain("FOR SHARE OF g, m, u, t, i");
    expect(sql).toContain("AT TIME ZONE 'UTC'");
    expect(sql).toContain("g.\"permission\" = 'permission.manage'");
    expect(values).toContain("admin-grant");
    expect(values).toContain("admin-member");
    expect(values).toContain("admin-membership");
    expect(values).toContain("admin-identity");
    expect(values).toContain("admin-subject");
    expect(values).toContain("tenant-a");
  });

  it("denies missing or revoked durable authority", async () => {
    expect(await lock(
      transaction([]), candidate(), "tenant-a", policy,
    )).toEqual({ status: "DENIED" });
  });

  it.each([
    [{ id: "other-grant" }],
    [{ id: "admin-grant" }, { id: "admin-grant" }],
  ])("rejects inconsistent database results", async rows => {
    expect(await lock(
      transaction(rows), candidate(), "tenant-a", policy,
    )).toEqual({ status: "UNAVAILABLE" });
  });

  it.each([
    ["tenantId", "tenant-b"],
    ["permission", "catalog.operate"],
    ["identityId", ""],
    ["memberId", ""],
    ["membershipId", ""],
  ])("rejects invalid administrator %s", async (field, value) => {
    const tx = transaction();
    const evidence = candidate();
    evidence[field] = value;

    expect(await lock(
      tx, evidence, "tenant-a", policy,
    )).toEqual({ status: "INVALID" });

    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it.each([
    ["tenantId", "tenant-b"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["permission", "catalog.operate"],
  ])("rejects mismatched grant binding %s", async (field, value) => {
    const evidence = candidate();
    evidence.grant.binding[field] = value;

    expect(await lock(
      transaction(), evidence, "tenant-a", policy,
    )).toEqual({ status: "INVALID" });
  });

  it.each([
    ["grantVersion", 1],
    ["grantId", ""],
    ["status", "DENIED"],
  ])("rejects invalid grant %s", async (field, value) => {
    const evidence = candidate();
    evidence.grant[field] = value;

    expect(await lock(
      transaction(), evidence, "tenant-a", policy,
    )).toEqual({ status: "INVALID" });
  });

  it("fails closed without freshness policy", async () => {
    const tx = transaction();

    expect(await lock(
      tx, candidate(), "tenant-a",
    )).toEqual({ status: "UNAVAILABLE" });

    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects expired evidence before acquiring locks", async () => {
    const tx = transaction();
    const evidence = candidate();

    evidence.session.freshUntil =
      new Date(Date.now() - 10).toISOString();

    expect(await lock(
      tx, evidence, "tenant-a", policy,
    )).toEqual({ status: "STALE" });

    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects evidence that expires while waiting for locks", async () => {
    vi.useFakeTimers();

    try {
      const tx = transaction();

      tx.$queryRaw.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 25000);
        return [{ id: "admin-grant" }];
      });

      expect(await lock(
        tx, candidate(), "tenant-a", policy,
      )).toEqual({ status: "STALE" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains the captured evidence during asynchronous locking", async () => {
    const tx = transaction();
    const evidence = candidate();

    tx.$queryRaw.mockImplementation(async () => {
      evidence.grant.grantId = "other-grant";
      evidence.session.freshUntil = "invalid";
      return [{ id: "admin-grant" }];
    });

    expect(await lock(
      tx, evidence, "tenant-a", policy,
    )).toEqual({ status: "DURABLE_AUTHORITY_LOCKED" });
  });

  it("fails closed on database errors", async () => {
    const tx = transaction();

    tx.$queryRaw.mockRejectedValue(
      new Error("synthetic transaction failure"),
    );

    expect(await lock(
      tx, candidate(), "tenant-a", policy,
    )).toEqual({ status: "UNAVAILABLE" });
  });
});