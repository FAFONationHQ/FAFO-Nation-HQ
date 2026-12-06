import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  resolveExecutionEvidence,
} from "../../lib/foundation/execution-identity-membership.ts";

const request = {
  credential: "synthetic-credential",
  tenantId: "tenant-a",
  permission: "catalog.operate",
};

function harness() {
  const calls = [];

  const identity = {
    id: "identity-a",
    memberId: "member-a",
    provider: "synthetic-provider",
    providerSubject: "subject-a",
    status: "ACTIVE",
  };

  const membership = {
    id: "membership-a",
    memberId: "member-a",
    tenantId: "tenant-a",
    status: "ACTIVE",
  };

  const member = { id: "member-a", status: "ACTIVE" };
  const tenant = { id: "tenant-a", status: "ACTIVE" };

  const dependencies = {
    members: {
      async read(id) {
        calls.push("member");
        assert.equal(id, "member-a");
        return member;
      },
    },
    tenants: {
      async read(id) {
        calls.push("tenant");
        assert.equal(id, "tenant-a");
        return tenant;
      },
    },
    sessionVerifier: {
      async verify(query) {
        calls.push("session");
        return {
          status: "VERIFIED",
          actorKind: "HUMAN",
          provider: identity.provider,
          providerSubject: identity.providerSubject,
          sessionId: "session-a",
          verificationReference: "verification-a",
          authorityId: "session-authority",
          authorityVersion: 1,
          authenticatedAt: new Date(Date.now() - 1000).toISOString(),
          verifiedAt: query.binding.evaluatedAt,
          freshUntil: new Date(Date.now() + 60000).toISOString(),
          binding: { ...query.binding },
        };
      },
    },
    identities: {
      async resolve(provider, subject) {
        calls.push("identity");
        assert.equal(provider, "synthetic-provider");
        assert.equal(subject, "subject-a");
        return {
          established: true,
          memberId: identity.memberId,
          identity,
        };
      },
    },
    memberships: {
      async read(memberId, tenantId) {
        calls.push("membership");
        assert.equal(memberId, "member-a");
        assert.equal(tenantId, "tenant-a");
        return membership;
      },
    },
    permissions: {
      async evaluate(query) {
        calls.push("permission");
        assert.equal(query.memberId, "member-a");
        assert.equal(query.tenantId, "tenant-a");
        assert.equal(query.membershipId, "membership-a");
        return {
          status: "GRANTED",
          authorityId: "permission-authority",
          authorityVersion: 1,
          grantId: "grant-a",
          grantVersion: 1,
          effectiveAt: query.evaluatedAt,
          freshUntil: new Date(Date.now() + 60000).toISOString(),
          binding: { ...query },
        };
      },
    },
    freshnessPolicy: {
      maximumAuthenticationAgeMs: 900000,
      maximumSessionVerificationAgeMs: 30000,
      maximumPermissionEvaluationAgeMs: 15000,
    },
  };

  return { dependencies, calls, identity, membership, member, tenant };
}

for (const permission of [
  "catalog.operate",
  "custom-shop.operate",
  "permission.manage",
]) {
  test(`exact evidence chain: ${permission}`, async () => {
    const h = harness();

    const result = await resolveExecutionEvidence(
      { ...request, permission },
      h.dependencies,
    );

    assert.equal(result.status, "EVIDENCE_CANDIDATE");
    assert.deepEqual(h.calls, [
      "session", "identity", "member", "tenant", "membership", "permission",
    ]);

    assert.equal(result.candidate.permission, permission);
    assert.equal(result.candidate.grant.binding.permission, permission);
    assert.equal(result.candidate.memberId, "member-a");
    assert.equal(result.candidate.identityId, "identity-a");
    assert.equal(result.candidate.membershipId, "membership-a");
    assert.ok(Object.isFrozen(result.candidate));
    assert.equal(Object.hasOwn(result, "allowed"), false);
    assert.equal(Object.hasOwn(result.candidate, "authorization"), false);
    assert.equal(JSON.stringify(result).includes(request.credential), false);
  });
}

for (const [field, value] of [
  ["tenantId", ""],
  ["permission", "*"],
  ["permission", "OWNER_OPERATOR"],
]) {
  test(`invalid request ${field}: ${value}`, async () => {
    const h = harness();

    const result = await resolveExecutionEvidence(
      { ...request, [field]: value },
      h.dependencies,
    );

    assert.equal(result.status, "INVALID");
    assert.deepEqual(h.calls, []);
  });
}

test("missing freshness policy prevents evaluation", async () => {
  const h = harness();
  delete h.dependencies.freshnessPolicy;

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "UNAVAILABLE",
  );

  assert.deepEqual(h.calls, []);
});

test("missing session verifier prevents identity lookup", async () => {
  const h = harness();
  delete h.dependencies.sessionVerifier;

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "UNAVAILABLE",
  );

  assert.deepEqual(h.calls, []);
});

test("session denial prevents identity lookup", async () => {
  const h = harness();

  h.dependencies.sessionVerifier.verify = async () => ({
    status: "DENIED",
  });

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "DENIED",
  );

  assert.deepEqual(h.calls, []);
});

for (const reason of [
  "NOT_ESTABLISHED",
  "REVOKED",
  "INVALID_MAPPING",
]) {
  test(`identity rejection: ${reason}`, async () => {
    const h = harness();

    h.dependencies.identities.resolve = async () => ({
      established: false,
      reason,
    });

    assert.equal(
      (await resolveExecutionEvidence(request, h.dependencies)).status,
      reason === "INVALID_MAPPING" ? "INVALID" : "DENIED",
    );

    assert.deepEqual(h.calls, ["session"]);
  });
}

for (const [field, value] of [
  ["provider", "foreign-provider"],
  ["providerSubject", "foreign-subject"],
  ["memberId", "foreign-member"],
  ["status", "REVOKED"],
  ["id", ""],
  ["revokedAt", "2026-12-05T20:00:00Z"],
]) {
  test(`inconsistent identity ${field}`, async () => {
    const h = harness();

    h.dependencies.identities.resolve = async () => ({
      established: true,
      memberId: "member-a",
      identity: { ...h.identity, [field]: value },
    });

    assert.equal(
      (await resolveExecutionEvidence(request, h.dependencies)).status,
      "INVALID",
    );

    assert.deepEqual(h.calls, ["session"]);
  });
}

test("missing membership prevents permission lookup", async () => {
  const h = harness();
  h.dependencies.memberships.read = async () => null;

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "DENIED",
  );

  assert.deepEqual(h.calls, ["session", "identity", "member", "tenant"]);
});

for (const [field, value, expected] of [
  ["status", "SUSPENDED", "DENIED"],
  ["status", "UNKNOWN", "INVALID"],
  ["tenantId", "tenant-b", "INVALID"],
  ["memberId", "member-b", "INVALID"],
  ["id", "", "INVALID"],
]) {
  test(`membership rejection ${field}: ${value}`, async () => {
    const h = harness();
    h.membership[field] = value;

    assert.equal(
      (await resolveExecutionEvidence(request, h.dependencies)).status,
      expected,
    );

    assert.deepEqual(h.calls, [
      "session", "identity", "member", "tenant", "membership",
    ]);
  });
}

test("membership alone cannot confer permission", async () => {
  const h = harness();
  delete h.dependencies.permissions;

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "UNAVAILABLE",
  );
});

test("explicit permission denial prevents candidate", async () => {
  const h = harness();

  h.dependencies.permissions.evaluate = async () => ({
    status: "DENIED",
  });

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "DENIED",
  );
});

for (const field of ["identities", "members", "tenants", "memberships", "permissions"]) {
  test(`dependency failure: ${field}`, async () => {
    const h = harness();

    const method = {
      identities: "resolve",
      members: "read",
      tenants: "read",
      memberships: "read",
      permissions: "evaluate",
    }[field];

    h.dependencies[field][method] = async () => {
      throw new Error("unavailable");
    };

    assert.equal(
      (await resolveExecutionEvidence(request, h.dependencies)).status,
      "UNAVAILABLE",
    );
  });
}

test("session expiry during permission evaluation prevents candidate", async () => {
  vi.useFakeTimers();

  try {
    const h = harness();
    const evaluate = h.dependencies.permissions.evaluate;

    h.dependencies.permissions.evaluate = async query => {
      const result = await evaluate(query);
      vi.setSystemTime(new Date(Date.now() + 120000));
      return result;
    };

    assert.equal(
      (await resolveExecutionEvidence(request, h.dependencies)).status,
      "STALE",
    );
  } finally {
    vi.useRealTimers();
  }
});

test("caller mutation cannot change tenant or permission", async () => {
  const h = harness();
  const input = { ...request };
  const verify = h.dependencies.sessionVerifier.verify;

  h.dependencies.sessionVerifier.verify = async query => {
    input.tenantId = "tenant-b";
    input.permission = "permission.manage";
    return verify(query);
  };

  const result = await resolveExecutionEvidence(
    input, h.dependencies,
  );

  assert.equal(result.status, "EVIDENCE_CANDIDATE");
  assert.equal(result.candidate.tenantId, "tenant-a");
  assert.equal(result.candidate.permission, "catalog.operate");
});

test("policy mutation cannot expand in-flight freshness", async () => {
  const h = harness();
  h.dependencies.freshnessPolicy.maximumAuthenticationAgeMs = 1;

  const verify = h.dependencies.sessionVerifier.verify;

  h.dependencies.sessionVerifier.verify = async query => {
    h.dependencies.freshnessPolicy.maximumAuthenticationAgeMs = 900000;
    return verify(query);
  };

  assert.equal(
    (await resolveExecutionEvidence(request, h.dependencies)).status,
    "STALE",
  );
});

test("identity and membership mutation cannot alter candidate", async () => {
  const h = harness();

  const result = await resolveExecutionEvidence(
    request, h.dependencies,
  );

  h.identity.memberId = "changed";
  h.membership.id = "changed";

  assert.equal(result.status, "EVIDENCE_CANDIDATE");
  assert.equal(result.candidate.memberId, "member-a");
  assert.equal(result.candidate.membershipId, "membership-a");
});

for (const authority of ["member", "tenant"]) {
  for (const [field, value, expected] of [
    ["status", "SUSPENDED", "DENIED"],
    ["status", "UNKNOWN", "INVALID"],
    ["id", "foreign-id", "INVALID"],
    ["id", "", "INVALID"],
    ["suspensionEffectiveAt", "2026-12-05T20:00:00Z", "INVALID"],
    ["suspensionReason", "suspended", "INVALID"],
  ]) {
    test(`${authority} authority rejects ${field}: ${value}`, async () => {
      const h = harness();
      h[authority][field] = value;

      const result = await resolveExecutionEvidence(
        request, h.dependencies,
      );

      assert.equal(result.status, expected);
      assert.equal(h.calls.includes("membership"), false);
      assert.equal(h.calls.includes("permission"), false);
    });
  }

  test(`missing ${authority} authority denies candidate`, async () => {
    const h = harness();
    h.dependencies[`${authority}s`].read = async () => null;

    const result = await resolveExecutionEvidence(
      request, h.dependencies,
    );

    assert.equal(result.status, "DENIED");
    assert.equal(h.calls.includes("permission"), false);
  });

  test(`missing ${authority} repository fails closed`, async () => {
    const h = harness();
    delete h.dependencies[`${authority}s`];

    const result = await resolveExecutionEvidence(
      request, h.dependencies,
    );

    assert.equal(result.status, "UNAVAILABLE");
    assert.equal(h.calls.includes("permission"), false);
  });
}

for (const field of [
  "suspensionEffectiveAt",
  "suspensionReason",
]) {
  test(`active membership with ${field} rejected`, async () => {
    const h = harness();
    h.membership[field] = "contradictory-provenance";

    const result = await resolveExecutionEvidence(
      request, h.dependencies,
    );

    assert.equal(result.status, "INVALID");
    assert.equal(h.calls.includes("permission"), false);
  });
}