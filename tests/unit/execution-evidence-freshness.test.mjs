import assert from "node:assert/strict";
import { test } from "vitest";

import {
  evaluateExecutionEvidenceFreshness,
} from "../../lib/foundation/execution-evidence-freshness.ts";

const now = "2026-12-05T20:00:00.000Z";

const session = {
  status: "VERIFIED",
  actorKind: "HUMAN",
  authenticatedAt: "2026-12-05T19:50:00.000Z",
  verifiedAt: "2026-12-05T19:59:50.000Z",
  freshUntil: "2026-12-05T20:01:00.000Z",
  binding: {
    evaluatedAt: "2026-12-05T19:59:51.000Z",
  },
};

const permission = {
  status: "GRANTED",
  effectiveAt: "2026-12-05T19:00:00.000Z",
  freshUntil: "2026-12-05T20:01:00.000Z",
  binding: {
    evaluatedAt: "2026-12-05T19:59:55.000Z",
  },
};

const policy = {
  maximumAuthenticationAgeMs: 900000,
  maximumSessionVerificationAgeMs: 30000,
  maximumPermissionEvaluationAgeMs: 15000,
};

function evaluate(
  s = session,
  p = permission,
  time = now,
  limits = policy,
) {
  return evaluateExecutionEvidenceFreshness(
    s, p, time, limits,
  );
}

test("fresh evidence satisfies explicit policy", () => {
  const result = evaluate();
  assert.equal(result.status, "FRESH");
  assert.ok(Object.isFrozen(result));
  assert.equal(Object.hasOwn(result, "allowed"), false);
});

test("missing policy fails closed", () => {
  assert.equal(
    evaluateExecutionEvidenceFreshness(
      session, permission, now,
    ).status,
    "POLICY_UNAVAILABLE",
  );
});

for (const field of Object.keys(policy)) {
  for (const value of [0, -1, 1.5, Infinity, NaN, "30000"]) {
    test(`invalid policy ${field}: ${value}`, () => {
      assert.equal(
        evaluate(session, permission, now, {
          ...policy,
          [field]: value,
        }).status,
        "INVALID",
      );
    });
  }
}

for (const [field, value] of [
  ["maximumAuthenticationAgeMs", 600000],
  ["maximumSessionVerificationAgeMs", 10000],
  ["maximumPermissionEvaluationAgeMs", 5000],
]) {
  test(`exclusive freshness limit: ${field}`, () => {
    assert.equal(
      evaluate(session, permission, now, {
        ...policy,
        [field]: value,
      }).status,
      "STALE",
    );
  });
}

test("session expiry is exclusive", () => {
  assert.equal(
    evaluate({
      ...session,
      freshUntil: now,
    }).status,
    "STALE",
  );
});

test("permission expiry is exclusive", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      freshUntil: now,
    }).status,
    "STALE",
  );
});

test("future session verification rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      verifiedAt: "2026-12-05T20:00:01.000Z",
    }).status,
    "INVALID",
  );
});

test("authentication after verification rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      authenticatedAt: now,
    }).status,
    "INVALID",
  );
});

test("future session evaluation rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      binding: {
        evaluatedAt: "2026-12-05T20:00:01.000Z",
      },
    }).status,
    "INVALID",
  );
});

test("permission evaluated before session rejected", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      binding: {
        evaluatedAt: "2026-12-05T19:59:49.000Z",
      },
    }).status,
    "INVALID",
  );
});

test("future permission evaluation rejected", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      binding: {
        evaluatedAt: "2026-12-05T20:00:01.000Z",
      },
    }).status,
    "INVALID",
  );
});

test("permission not yet effective at evaluation rejected", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      effectiveAt: now,
    }).status,
    "INVALID",
  );
});

test("session already expired at evaluation rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      freshUntil: session.binding.evaluatedAt,
    }).status,
    "INVALID",
  );
});

test("permission already expired at evaluation rejected", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      freshUntil: permission.binding.evaluatedAt,
    }).status,
    "INVALID",
  );
});

test("invalid calendar timestamp rejected", () => {
  assert.equal(
    evaluate(session, permission, "2026-02-30T00:00:00Z").status,
    "INVALID",
  );
});

test("non-human session rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      actorKind: "SERVICE",
    }).status,
    "INVALID",
  );
});

test("unverified session rejected", () => {
  assert.equal(
    evaluate({
      ...session,
      status: "DENIED",
    }).status,
    "INVALID",
  );
});

test("ungranted permission rejected", () => {
  assert.equal(
    evaluate(session, {
      ...permission,
      status: "DENIED",
    }).status,
    "INVALID",
  );
});

test("missing evidence rejected", () => {
  assert.equal(
    evaluate(null, permission).status,
    "INVALID",
  );
});

test("stricter policy cannot expand freshness", () => {
  assert.equal(evaluate().status, "FRESH");

  assert.equal(
    evaluate(session, permission, now, {
      ...policy,
      maximumPermissionEvaluationAgeMs: 1000,
    }).status,
    "STALE",
  );
});

test("freshness is re-evaluated as execution time advances", () => {
  assert.equal(evaluate().status, "FRESH");

  assert.equal(
    evaluate(
      session,
      permission,
      "2026-12-05T20:00:10.000Z",
    ).status,
    "STALE",
  );
});