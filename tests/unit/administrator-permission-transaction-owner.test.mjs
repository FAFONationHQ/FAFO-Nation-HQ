import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock(
  "../../lib/foundation/administrator-execution-evidence",
  () => ({
    resolveAdministratorExecutionEvidence: vi.fn(),
  }),
);

vi.mock(
  "../../lib/foundation/administrator-authority-lock",
  () => ({
    lockAdministratorAuthority: vi.fn(),
  }),
);

vi.mock(
  "../../lib/foundation/tenant-permission-transaction",
  () => ({
    applyPermissionTransaction: vi.fn(),
  }),
);

import {
  resolveAdministratorExecutionEvidence as resolve,
} from "../../lib/foundation/administrator-execution-evidence";

import {
  lockAdministratorAuthority as lock,
} from "../../lib/foundation/administrator-authority-lock";

import {
  applyPermissionTransaction as apply,
} from "../../lib/foundation/tenant-permission-transaction";

import {
  InternalAdministratorPermissionTransactionOwner as Owner,
} from "../../lib/foundation/administrator-permission-transaction-owner";

const operation = (overrides = {}) => ({
  tenantId: "tenant-a",
  memberId: "target-member",
  membershipId: "target-membership",
  permission: "catalog.operate",
  grantId: "target-grant",
  operationId: "operation-a",
  action: "ISSUE",
  expectedVersion: null,
  ...overrides,
});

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
      verificationReference: "session-evidence",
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

function harness({ commitFailure = false } = {}) {
  const events = [];
  const tx = {};

  const client = {
    $transaction: vi.fn(async callback => {
      events.push("BEGIN");

      try {
        const receipt = await callback(tx);

        if (commitFailure) {
          throw new Error("synthetic commit uncertainty");
        }

        events.push("COMMIT");
        return receipt;
      } catch (error) {
        events.push("ABORT");
        throw error;
      }
    }),
  };

  const dependencies = {
    sessionVerifier: { verify: vi.fn() },
    identities: { resolve: vi.fn() },
    members: { read: vi.fn() },
    tenants: { read: vi.fn() },
    memberships: { read: vi.fn() },
    permissions: { evaluate: vi.fn() },
    freshnessPolicy: {
      maximumAuthenticationAgeMs: 60000,
      maximumSessionVerificationAgeMs: 30000,
      maximumPermissionEvaluationAgeMs: 30000,
    },
  };

  return {
    owner: new Owner(client, dependencies),
    client,
    tx,
    events,
    dependencies,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  resolve.mockImplementation(async input => ({
    status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
    operation: input,
    administrator: candidate(),
  }));

  lock.mockResolvedValue({
    status: "DURABLE_AUTHORITY_LOCKED",
  });

  apply.mockImplementation(async (_tx, input, provenance) => ({
    status: "APPLIED_UNCOMMITTED",
    tenantId: input.tenantId,
    grantId: input.grantId,
    operationId: input.operationId,
    action: input.action,
    version: input.action === "ISSUE" ? 0 : 1,
    recordedAt: provenance.recordedAt,
  }));
});

describe("internal administrator transaction owner", () => {
  it("returns committed receipt only after transaction completion", async () => {
    const h = harness();

    const result = await h.owner.execute(
      operation(), "synthetic-credential",
    );

    expect(result.status).toBe("COMMITTED");
    expect(result.version).toBe(0);
    expect(h.events).toEqual(["BEGIN", "COMMIT"]);
    expect(Object.isFrozen(result)).toBe(true);

    expect(h.client.$transaction.mock.calls[0][1])
      .toEqual({
        isolationLevel: "Serializable",
        maxWait: 5000,
        timeout: 15000,
      });

    expect(lock.mock.calls[0][0]).toBe(h.tx);
    expect(apply.mock.calls[0][0]).toBe(h.tx);

    expect(lock.mock.invocationCallOrder[0])
      .toBeLessThan(apply.mock.invocationCallOrder[0]);

    expect(apply.mock.calls[0][2]).toEqual({
      subjectId: "admin-member",
      evidenceReference: "session-evidence",
      authorityReference: "admin-grant",
      recordedAt: result.recordedAt,
    });

    expect(JSON.stringify(result))
      .not.toContain("synthetic-credential");
  });

  it("commits exact revocation", async () => {
    const h = harness();

    const result = await h.owner.execute(
      operation({ action: "REVOKE", expectedVersion: 0 }),
      "credential",
    );

    expect(result.status).toBe("COMMITTED");
    expect(result.version).toBe(1);
    expect(result.action).toBe("REVOKE");
  });

  it("rejects injected provenance before authentication", async () => {
    const h = harness();

    expect(await h.owner.execute(
      operation({ subjectId: "fabricated" }),
      "credential",
    )).toEqual({ status: "INVALID_REQUEST" });

    expect(resolve).not.toHaveBeenCalled();
    expect(h.client.$transaction).not.toHaveBeenCalled();
  });

  it.each(["permission.manage", "system.administer"])(
    "rejects privileged delegation %s",
    async permission => {
      const h = harness();

      expect(await h.owner.execute(
        operation({ permission }), "credential",
      )).toEqual({ status: "RESTRICTED_PERMISSION" });

      expect(h.client.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(["DENIED", "INVALID", "UNAVAILABLE", "STALE"])(
    "rejects upstream authority status %s",
    async status => {
      const h = harness();
      resolve.mockResolvedValue({ status });

      expect(await h.owner.execute(
        operation(), "credential",
      )).toEqual({ status });

      expect(h.client.$transaction).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it.each(["DENIED", "INVALID", "UNAVAILABLE", "STALE"])(
    "aborts on transaction authority status %s",
    async status => {
      const h = harness();
      lock.mockResolvedValue({ status });

      expect(await h.owner.execute(
        operation(), "credential",
      )).toEqual({ status });

      expect(h.events).toEqual(["BEGIN", "ABORT"]);
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it("aborts on permission write failure", async () => {
    const h = harness();
    apply.mockRejectedValue(new Error("synthetic write failure"));

    expect(await h.owner.execute(
      operation(), "credential",
    )).toEqual({ status: "TRANSACTION_UNCONFIRMED" });

    expect(h.events).toEqual(["BEGIN", "ABORT"]);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("never reports committed when transaction completion fails", async () => {
    const h = harness({ commitFailure: true });

    expect(await h.owner.execute(
      operation(), "credential",
    )).toEqual({ status: "TRANSACTION_UNCONFIRMED" });

    expect(h.events).toEqual(["BEGIN", "ABORT"]);
    expect(h.client.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["tenantId", "tenant-b"],
    ["grantId", "other-grant"],
    ["operationId", "other-operation"],
    ["action", "REVOKE"],
    ["version", 1],
    ["recordedAt", "invalid"],
    ["status", "COMMITTED"],
  ])("aborts on inconsistent receipt %s", async (field, value) => {
    const h = harness();

    apply.mockImplementation(async (_tx, input, provenance) => ({
      status: "APPLIED_UNCOMMITTED",
      tenantId: input.tenantId,
      grantId: input.grantId,
      operationId: input.operationId,
      action: input.action,
      version: 0,
      recordedAt: provenance.recordedAt,
      [field]: value,
    }));

    expect(await h.owner.execute(
      operation(), "credential",
    )).toEqual({ status: "TRANSACTION_UNCONFIRMED" });

    expect(h.events).toEqual(["BEGIN", "ABORT"]);
  });

  it("aborts if evidence expires before permission write", async () => {
    vi.useFakeTimers();

    try {
      const h = harness();

      lock.mockImplementation(async () => {
        vi.setSystemTime(Date.now() + 25000);
        return { status: "DURABLE_AUTHORITY_LOCKED" };
      });

      expect(await h.owner.execute(
        operation(), "credential",
      )).toEqual({ status: "STALE" });

      expect(apply).not.toHaveBeenCalled();
      expect(h.events).toEqual(["BEGIN", "ABORT"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts if evidence expires during permission write", async () => {
    vi.useFakeTimers();

    try {
      const h = harness();

      apply.mockImplementation(async (_tx, input, provenance) => {
        vi.setSystemTime(Date.now() + 25000);

        return {
          status: "APPLIED_UNCOMMITTED",
          tenantId: input.tenantId,
          grantId: input.grantId,
          operationId: input.operationId,
          action: input.action,
          version: 0,
          recordedAt: provenance.recordedAt,
        };
      });

      expect(await h.owner.execute(
        operation(), "credential",
      )).toEqual({ status: "STALE" });

      expect(h.events).toEqual(["BEGIN", "ABORT"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains the original operation across authentication", async () => {
    const h = harness();
    const input = operation();

    resolve.mockImplementation(async prepared => {
      input.tenantId = "tenant-b";
      input.permission = "permission.manage";

      return {
        status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
        operation: prepared,
        administrator: candidate(),
      };
    });

    const result = await h.owner.execute(input, "credential");

    expect(result.status).toBe("COMMITTED");
    expect(apply.mock.calls[0][1].tenantId).toBe("tenant-a");
    expect(apply.mock.calls[0][1].permission)
      .toBe("catalog.operate");
  });

  it("does not retry unexpected authentication failures", async () => {
    const h = harness();

    resolve.mockRejectedValue(
      new Error("synthetic provider failure"),
    );

    expect(await h.owner.execute(
      operation(), "credential",
    )).toEqual({ status: "TRANSACTION_UNCONFIRMED" });

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(h.client.$transaction).not.toHaveBeenCalled();
  });
});