import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("../../lib/foundation/owner-recovery-trust.ts", () => ({
  stageOwnerRecoveryAuthorization: vi.fn(),
}));

import {
  stageOwnerRecoveryAuthorization,
} from "../../lib/foundation/owner-recovery-trust.ts";

import {
  qualifyRecoveryTransactionBoundary,
} from "../../lib/foundation/owner-recovery-transaction-boundary.ts";

function fixture() {
  const now = Date.now();

  const expected = {
    tenantId: "test-tenant",
    identityId: "test-identity",
    memberId: "test-member",
    membershipId: "test-membership",
    incidentId: "test-incident",
    authorizationId: "test-authorization",
    trustKeyId: "a".repeat(64),
    operation: "RESTORE_PERMISSION_MANAGE",
    targetId: "initial-permission-manage-v1",
    replacementFingerprint: null,
    issuedAt: now - 1000,
    expiresAt: now + 30000,
  };

  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
  };

  const db = {
    $transaction: vi.fn(async callback => callback(tx)),
  };

  return {
    expected,
    supplied: structuredClone(expected),
    signature: new Uint8Array(64),
    reference: "b".repeat(64),
    db,
    tx,
  };
}

function run(f) {
  return qualifyRecoveryTransactionBoundary(
    f.db,
    f.expected,
    f.supplied,
    f.signature,
    f.reference,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(stageOwnerRecoveryAuthorization)
    .mockResolvedValue(undefined);
});

describe("private recovery transaction boundary", () => {
  it("owns a serializable transaction and stages once", async () => {
    const f = fixture();
    const result = await run(f);

    expect(f.db.$transaction).toHaveBeenCalledTimes(1);
    expect(f.db.$transaction.mock.calls[0][1])
      .toMatchObject({ isolationLevel: "Serializable" });

    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);

    expect(stageOwnerRecoveryAuthorization)
      .toHaveBeenCalledTimes(1);

    expect(stageOwnerRecoveryAuthorization)
      .toHaveBeenCalledWith(
        f.tx,
        f.expected,
        f.supplied,
        f.signature,
        f.reference,
      );

    expect(result.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(result.automaticRetryAllowed).toBe(false);
    expect(result.authorityConferred).toBe(false);
  });

  it("never returns a committable callback result", async () => {
    const f = fixture();

    f.db.$transaction.mockImplementation(async callback => {
      await expect(callback(f.tx)).rejects.toThrow(
        "RECOVERY_MUTATION_ENFORCEMENT_PENDING",
      );
    });

    expect((await run(f)).status)
      .toBe("TRANSACTION_UNCONFIRMED");
  });

  it.each([
    ["tenantId", "other-tenant"],
    ["identityId", "other-identity"],
    ["memberId", "other-member"],
    ["membershipId", "other-membership"],
    ["incidentId", "other-incident"],
    ["targetId", "other-grant"],
    ["authorizationId", "other-authorization"],
  ])("rejects substituted authorization field %s", async (key, value) => {
    const f = fixture();
    f.supplied[key] = value;

    expect((await run(f)).status).toBe("REJECTED");
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed signature length", async () => {
    const f = fixture();
    f.signature = new Uint8Array(63);

    expect((await run(f)).status).toBe("REJECTED");
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed result identity", async () => {
    const f = fixture();
    f.reference = "invalid";

    expect((await run(f)).status).toBe("REJECTED");
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects expired authorization before opening a transaction", async () => {
    const f = fixture();
    f.expected.issuedAt = Date.now() - 10000;
    f.expected.expiresAt = Date.now() - 1;
    f.supplied = structuredClone(f.expected);

    expect((await run(f)).status).toBe("REJECTED");
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });

  it("does not retry staging failure", async () => {
    const f = fixture();

    vi.mocked(stageOwnerRecoveryAuthorization)
      .mockRejectedValueOnce(new Error("RECOVERY_TRUST_DENIED"));

    const result = await run(f);

    expect(result.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(result.automaticRetryAllowed).toBe(false);
    expect(result.freshAuthorizationRequired).toBe(true);
    expect(f.db.$transaction).toHaveBeenCalledTimes(1);
    expect(stageOwnerRecoveryAuthorization)
      .toHaveBeenCalledTimes(1);
  });

  it("does not infer rollback from connection failure", async () => {
    const f = fixture();

    f.db.$transaction.mockRejectedValueOnce(
      new Error("connection lost"),
    );

    const result = await run(f);

    expect(result.status).toBe("TRANSACTION_UNCONFIRMED");
    expect(result.reconciliationRequired).toBe(true);
    expect(f.db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("does not stage if transaction configuration fails", async () => {
    const f = fixture();

    f.tx.$queryRaw.mockRejectedValueOnce(
      new Error("configuration denied"),
    );

    expect((await run(f)).status)
      .toBe("TRANSACTION_UNCONFIRMED");

    expect(stageOwnerRecoveryAuthorization)
      .not.toHaveBeenCalled();
  });

  it("snapshots caller material before transaction acquisition", async () => {
    const f = fixture();
    const original = structuredClone(f.expected);

    f.db.$transaction.mockImplementation(async callback => {
      f.expected.incidentId = "substituted";
      f.supplied.incidentId = "substituted";
      f.signature[0] = 99;
      return callback(f.tx);
    });

    await run(f);

    expect(stageOwnerRecoveryAuthorization)
      .toHaveBeenCalledWith(
        f.tx,
        original,
        original,
        new Uint8Array(64),
        f.reference,
      );
  });
});
