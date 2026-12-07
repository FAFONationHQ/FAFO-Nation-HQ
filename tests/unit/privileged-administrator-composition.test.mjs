import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  createPrivilegedAdministratorTransactionOwner,
} from "../../lib/foundation/privileged-administrator-composition.ts";

const operation = Object.freeze({
  tenantId: "tenant-a",
  memberId: "target-member",
  membershipId: "target-membership",
  permission: "catalog.operate",
  grantId: "target-grant",
  operationId: "operation-a",
  action: "ISSUE",
  expectedVersion: null,
});

const credential = "synthetic-stage9h-credential";

const factorPolicy = Object.freeze({
  maximumFirstFactorAgeMs: 300000,
  maximumSecondFactorAgeMs: 120000,
});

function fixture(mutate = () => {}) {
  const transaction = vi.fn(async () => {
    throw new Error("Unexpected database transaction");
  });

  const identity = vi.fn(async () => ({
    established: false,
    reason: "NOT_FOUND",
  }));

  const ordinary = vi.fn();

  const dependencies = {
    sessionVerifier: { verify: ordinary },
    identities: { resolve: identity },
    members: { read: vi.fn() },
    tenants: { read: vi.fn() },
    memberships: { read: vi.fn() },
    permissions: { evaluate: vi.fn() },
    freshnessPolicy: {
      maximumAuthenticationAgeMs: 300000,
      maximumSessionVerificationAgeMs: 60000,
      maximumPermissionEvaluationAgeMs: 60000,
    },
  };

  const observe = vi.fn(async query => {
    const now = Date.parse(query.binding.evaluatedAt);

    const shared = {
      provider: "clerk",
      providerSubject: "synthetic-admin",
      sessionId: "synthetic-session",
      authorityId: "synthetic-authority",
      authorityVersion: 1,
      binding: { ...query.binding },
    };

    const observed = {
      status: "VERIFIED",
      session: {
        ...shared,
        status: "VERIFIED",
        actorKind: "HUMAN",
        verificationReference: "synthetic-reference",
        authenticatedAt: new Date(now - 60000).toISOString(),
        verifiedAt: query.binding.evaluatedAt,
        freshUntil: new Date(now + 60000).toISOString(),
      },
      factors: {
        ...shared,
        firstFactorVerifiedAt:
          new Date(now - 60000).toISOString(),
        secondFactorVerifiedAt:
          new Date(now - 30000).toISOString(),
      },
    };

    mutate(observed, now);

    return observed;
  });

  return {
    client: { $transaction: transaction },
    transaction,
    dependencies,
    ordinary,
    identity,
    observe,
    authority: { observe },
  };
}

function owner(f) {
  return createPrivilegedAdministratorTransactionOwner(
    f.client,
    f.dependencies,
    f.authority,
    factorPolicy,
  );
}

function noTransaction(f) {
  assert.equal(f.transaction.mock.calls.length, 0);
  assert.equal(f.ordinary.mock.calls.length, 0);
  assert.equal(f.dependencies.permissions.evaluate.mock.calls.length, 0);
}

test("valid MFA reaches independent identity resolution but cannot grant authority", async () => {
  const f = fixture();

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "DENIED");
  assert.equal(f.observe.mock.calls.length, 1);
  assert.deepEqual(f.identity.mock.calls, [
    ["clerk", "synthetic-admin"],
  ]);
  noTransaction(f);
});

test("missing MFA stops before identity and transaction", async () => {
  const f = fixture(o => {
    delete o.factors.secondFactorVerifiedAt;
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "DENIED");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("stale MFA cannot reach administrator identity resolution", async () => {
  const f = fixture((o, now) => {
    o.factors.secondFactorVerifiedAt =
      new Date(now - 120000).toISOString();
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "DENIED");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("revoked session stops before transaction", async () => {
  const f = fixture(o => {
    o.status = "DENIED";
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "DENIED");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("provider outage cannot fall back to ordinary authentication", async () => {
  const f = fixture(o => {
    o.status = "UNAVAILABLE";
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("missing privileged observation authority fails closed", async () => {
  const f = fixture();

  const instance = createPrivilegedAdministratorTransactionOwner(
    f.client,
    f.dependencies,
    undefined,
    factorPolicy,
  );

  assert.equal(
    (await instance.execute(operation, credential)).status,
    "UNAVAILABLE",
  );

  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("missing privileged policy fails closed", async () => {
  const f = fixture();

  const instance = createPrivilegedAdministratorTransactionOwner(
    f.client,
    f.dependencies,
    f.authority,
  );

  assert.equal(
    (await instance.execute(operation, credential)).status,
    "UNAVAILABLE",
  );

  assert.equal(f.observe.mock.calls.length, 0);
  noTransaction(f);
});

test("missing execution freshness policy fails closed", async () => {
  const f = fixture();

  delete f.dependencies.freshnessPolicy;

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(f.observe.mock.calls.length, 0);
  noTransaction(f);
});

test("restricted administrator delegation remains prohibited", async () => {
  const f = fixture();

  const result = await owner(f).execute({
    ...operation,
    permission: "permission.manage",
  }, credential);

  assert.equal(result.status, "RESTRICTED_PERMISSION");
  assert.equal(f.observe.mock.calls.length, 0);
  noTransaction(f);
});

test("caller-injected administrator provenance remains prohibited", async () => {
  const f = fixture();

  const result = await owner(f).execute({
    ...operation,
    subjectId: "fabricated-administrator",
  }, credential);

  assert.equal(result.status, "INVALID_REQUEST");
  assert.equal(f.observe.mock.calls.length, 0);
  noTransaction(f);
});

test("cross-session factor evidence cannot reach identity resolution", async () => {
  const f = fixture(o => {
    o.factors.sessionId = "different-session";
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "DENIED");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});

test("upstream exception cannot trigger an ordinary session fallback", async () => {
  const f = fixture(() => {
    throw new Error("Synthetic provider failure");
  });

  const result = await owner(f).execute(operation, credential);

  assert.equal(result.status, "UNAVAILABLE");
  assert.equal(f.identity.mock.calls.length, 0);
  noTransaction(f);
});