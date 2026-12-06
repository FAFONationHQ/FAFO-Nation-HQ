import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock(
  "../../lib/foundation/execution-identity-membership",
  () => ({
    resolveExecutionEvidence: vi.fn(),
  }),
);

import {
  resolveExecutionEvidence,
} from "../../lib/foundation/execution-identity-membership";

import {
  resolveAdministratorExecutionEvidence as resolve,
} from "../../lib/foundation/administrator-execution-evidence";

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

const dependencies = () => ({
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
});

function candidate() {
  const now = Date.now();
  const at = new Date(now - 100).toISOString();
  const expiry = new Date(now + 20000).toISOString();

  return {
    tenantId: "tenant-a",
    memberId: "admin-member",
    identityId: "admin-identity",
    membershipId: "admin-membership",
    permission: "permission.manage",
    evaluatedAt: at,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "synthetic",
      providerSubject: "admin-subject",
      sessionId: "admin-session",
      verificationReference: "session-evidence",
      authorityId: "synthetic-session-authority",
      authorityVersion: 1,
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
      authorityId: "synthetic-permission-authority",
      authorityVersion: 1,
      grantId: "administrator-grant",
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

function provide(value = candidate()) {
  resolveExecutionEvidence.mockResolvedValue({
    status: "EVIDENCE_CANDIDATE",
    candidate: value,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  provide();
});

describe("administrator execution evidence binding", () => {
  it("requires exact tenant permission.manage evidence", async () => {
    const deps = dependencies();
    const result = await resolve(
      operation(),
      "synthetic-credential",
      deps,
    );

    expect(resolveExecutionEvidence).toHaveBeenCalledTimes(1);

    expect(resolveExecutionEvidence.mock.calls[0][0])
      .toEqual({
        credential: "synthetic-credential",
        tenantId: "tenant-a",
        permission: "permission.manage",
      });

    expect(result.status)
      .toBe("ADMINISTRATOR_EVIDENCE_CANDIDATE");

    expect(result.operation.memberId).toBe("target-member");
    expect(result.administrator.memberId).toBe("admin-member");
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.operation)).toBe(true);
    expect(JSON.stringify(result))
      .not.toContain("synthetic-credential");
  });

  it("supports revocation without changing actor authority", async () => {
    const result = await resolve(operation({
      action: "REVOKE",
      expectedVersion: 0,
    }), "credential", dependencies());

    expect(result.status)
      .toBe("ADMINISTRATOR_EVIDENCE_CANDIDATE");

    expect(result.operation.action).toBe("REVOKE");
    expect(result.administrator.permission)
      .toBe("permission.manage");
  });

  it("rejects injected administrator evidence before resolution", async () => {
    const result = await resolve(operation({
      administrator: candidate(),
    }), "credential", dependencies());

    expect(result.status).toBe("INVALID_REQUEST");
    expect(resolveExecutionEvidence).not.toHaveBeenCalled();
  });

  it.each(["permission.manage", "system.administer"])(
    "rejects restricted delegation %s",
    async permission => {
      const result = await resolve(operation({
        permission,
      }), "credential", dependencies());

      expect(result.status).toBe("RESTRICTED_PERMISSION");
      expect(resolveExecutionEvidence).not.toHaveBeenCalled();
    },
  );

  it.each([
    "sessionVerifier",
    "permissions",
    "freshnessPolicy",
  ])("fails closed without %s", async field => {
    const deps = dependencies();
    delete deps[field];

    expect(await resolve(operation(), "credential", deps))
      .toEqual({ status: "UNAVAILABLE" });

    expect(resolveExecutionEvidence).not.toHaveBeenCalled();
  });

  it.each(["DENIED", "INVALID", "UNAVAILABLE", "STALE"])(
    "preserves upstream %s",
    async status => {
      resolveExecutionEvidence.mockResolvedValue({ status });

      expect(await resolve(
        operation(), "credential", dependencies(),
      )).toEqual({ status });
    },
  );

  it.each([
    ["tenantId", "tenant-b"],
    ["permission", "catalog.operate"],
    ["identityId", ""],
  ])("rejects administrator mismatch %s", async (field, value) => {
    provide({ ...candidate(), [field]: value });

    expect(await resolve(
      operation(), "credential", dependencies(),
    )).toEqual({ status: "INVALID" });
  });

  it.each([
    ["tenantId", "tenant-b"],
    ["memberId", "target-member"],
    ["membershipId", "target-membership"],
    ["permission", "system.administer"],
  ])("rejects permission binding mismatch %s",
    async (field, value) => {
      const evidence = candidate();
      evidence.grant.binding[field] = value;
      provide(evidence);

      expect(await resolve(
        operation(), "credential", dependencies(),
      )).toEqual({ status: "INVALID" });
    },
  );

  it.each([
    ["grantVersion", 1],
    ["grantId", ""],
  ])("rejects invalid durable grant %s", async (field, value) => {
    const evidence = candidate();
    evidence.grant[field] = value;
    provide(evidence);

    expect(await resolve(
      operation(), "credential", dependencies(),
    )).toEqual({ status: "INVALID" });
  });

  it("rejects evidence expired before composition completes", async () => {
    const evidence = candidate();
    evidence.session.freshUntil =
      new Date(Date.now() - 10).toISOString();

    provide(evidence);

    expect(await resolve(
      operation(), "credential", dependencies(),
    )).toEqual({ status: "STALE" });
  });

  it("rejects malformed freshness policy", async () => {
    const deps = dependencies();
    deps.freshnessPolicy.maximumAuthenticationAgeMs = 0;

    expect(await resolve(operation(), "credential", deps))
      .toEqual({ status: "INVALID" });
  });

  it("preserves the operation across asynchronous resolution", async () => {
    const input = operation();

    resolveExecutionEvidence.mockImplementation(async () => {
      input.tenantId = "tenant-b";
      input.permission = "permission.manage";

      return {
        status: "EVIDENCE_CANDIDATE",
        candidate: candidate(),
      };
    });

    const result = await resolve(
      input, "credential", dependencies(),
    );

    expect(result.status)
      .toBe("ADMINISTRATOR_EVIDENCE_CANDIDATE");

    expect(result.operation.tenantId).toBe("tenant-a");
    expect(result.operation.permission).toBe("catalog.operate");
  });

  it("fails closed on unexpected resolution errors", async () => {
    resolveExecutionEvidence.mockRejectedValue(
      new Error("synthetic authority failure"),
    );

    expect(await resolve(
      operation(), "credential", dependencies(),
    )).toEqual({ status: "UNAVAILABLE" });
  });
});