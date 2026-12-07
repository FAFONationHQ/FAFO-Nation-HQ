import assert from "node:assert/strict";
import { test } from "vitest";

import {
  createPrivilegedSessionVerificationAuthority,
} from "../../lib/foundation/privileged-session-verification.ts";

import {
  validateVerifiedSessionEvidence,
} from "../../lib/foundation/verified-session-evidence.ts";

const now = "2026-12-06T18:00:00.000Z";
const credential = "synthetic-stage9g-credential";

const policy = Object.freeze({
  maximumFirstFactorAgeMs: 300000,
  maximumSecondFactorAgeMs: 120000,
});

function observation(query) {
  return {
    status: "VERIFIED",
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "synthetic-user",
      sessionId: "synthetic-session",
      verificationReference: "synthetic-verification",
      authorityId: "synthetic-authority",
      authorityVersion: 1,
      authenticatedAt: "2026-12-06T17:58:30.000Z",
      verifiedAt: now,
      freshUntil: "2026-12-06T18:10:00.000Z",
      binding: { ...query.binding },
    },
    factors: {
      provider: "clerk",
      providerSubject: "synthetic-user",
      sessionId: "synthetic-session",
      authorityId: "synthetic-authority",
      authorityVersion: 1,
      binding: { ...query.binding },
      firstFactorVerifiedAt: "2026-12-06T17:58:30.000Z",
      secondFactorVerifiedAt: "2026-12-06T17:59:30.000Z",
    },
  };
}

function authority(mutate = () => {}, configuredPolicy = policy) {
  return createPrivilegedSessionVerificationAuthority({
    async observe(query) {
      const result = observation(query);
      mutate(result);
      return result;
    },
  }, configuredPolicy);
}

async function verify(mutate = () => {}, configuredPolicy = policy) {
  return validateVerifiedSessionEvidence(
    credential,
    now,
    authority(mutate, configuredPolicy),
  );
}

test("recent independently verified factors satisfy session evidence", async () => {
  const result = await verify();

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.actorKind, "HUMAN");
  assert.equal(
    result.evidence.freshUntil,
    "2026-12-06T18:01:30.000Z",
  );
});

test("factor freshness cannot extend the original session expiry", async () => {
  const result = await verify(o => {
    o.session.freshUntil = "2026-12-06T18:00:15.000Z";
  });

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(
    result.evidence.freshUntil,
    "2026-12-06T18:00:15.000Z",
  );
});

test("first-factor freshness can restrict session expiry", async () => {
  const result = await verify(o => {
    o.factors.firstFactorVerifiedAt =
      "2026-12-06T17:55:30.000Z";
  });

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(
    result.evidence.freshUntil,
    "2026-12-06T18:00:30.000Z",
  );
});

test("missing observation authority fails closed", async () => {
  const result = await validateVerifiedSessionEvidence(
    credential,
    now,
    createPrivilegedSessionVerificationAuthority(),
  );

  assert.equal(result.status, "UNAVAILABLE");
});

test("missing policy fails closed", async () => {
  const result = await validateVerifiedSessionEvidence(
    credential,
    now,
    createPrivilegedSessionVerificationAuthority({
      async observe(query) {
        return observation(query);
      },
    }),
  );

  assert.equal(result.status, "UNAVAILABLE");
});

for (const invalid of [0, -1, Infinity, NaN, 1.5]) {
  test(`invalid policy limit ${invalid} fails closed`, async () => {
    const result = await verify(() => {}, {
      ...policy,
      maximumSecondFactorAgeMs: invalid,
    });

    assert.equal(result.status, "UNAVAILABLE");
  });
}

test("policy is preserved against subsequent mutation", async () => {
  const mutable = { ...policy };
  const verifier = authority(o => {
    o.factors.secondFactorVerifiedAt =
      "2026-12-06T17:50:00.000Z";
  }, mutable);

  mutable.maximumSecondFactorAgeMs = 999999999;

  const result = await validateVerifiedSessionEvidence(
    credential,
    now,
    verifier,
  );

  assert.equal(result.status, "DENIED");
});

test("provider denial remains denial", async () => {
  const result = await verify(o => {
    o.status = "DENIED";
  });

  assert.equal(result.status, "DENIED");
});

test("provider unavailability remains unavailable", async () => {
  const result = await verify(o => {
    o.status = "UNAVAILABLE";
  });

  assert.equal(result.status, "UNAVAILABLE");
});

test("provider exception fails closed", async () => {
  const verifier = createPrivilegedSessionVerificationAuthority({
    async observe() {
      throw new Error("synthetic provider failure");
    },
  }, policy);

  const result = await validateVerifiedSessionEvidence(
    credential,
    now,
    verifier,
  );

  assert.equal(result.status, "UNAVAILABLE");
});

test("missing MFA evidence denies privileged session", async () => {
  const result = await verify(o => {
    delete o.factors;
  });

  assert.equal(result.status, "DENIED");
});

test("MFA enrollment without verification is insufficient", async () => {
  const result = await verify(o => {
    delete o.factors.secondFactorVerifiedAt;
    o.factors.mfaEnrolled = true;
  });

  assert.equal(result.status, "DENIED");
});

test("missing first factor denies privileged session", async () => {
  const result = await verify(o => {
    delete o.factors.firstFactorVerifiedAt;
  });

  assert.equal(result.status, "DENIED");
});

test("first-factor expiration boundary denies", async () => {
  const result = await verify(o => {
    o.factors.firstFactorVerifiedAt =
      "2026-12-06T17:55:00.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("second-factor expiration boundary denies", async () => {
  const result = await verify(o => {
    o.factors.secondFactorVerifiedAt =
      "2026-12-06T17:58:00.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("token renewal does not renew MFA evidence", async () => {
  const result = await verify(o => {
    o.session.freshUntil = "2026-12-06T18:30:00.000Z";
    o.factors.secondFactorVerifiedAt =
      "2026-12-06T17:45:00.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("future first-factor verification is rejected", async () => {
  const result = await verify(o => {
    o.factors.firstFactorVerifiedAt =
      "2026-12-06T18:00:01.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("future second-factor verification is rejected", async () => {
  const result = await verify(o => {
    o.factors.secondFactorVerifiedAt =
      "2026-12-06T18:00:01.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("factor timestamp after session verification is rejected", async () => {
  const result = await verify(o => {
    o.session.verifiedAt = "2026-12-06T17:59:00.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("malformed factor timestamps are rejected", async () => {
  const result = await verify(o => {
    o.factors.secondFactorVerifiedAt = "not-a-timestamp";
  });

  assert.equal(result.status, "DENIED");
});

for (const field of [
  "provider",
  "providerSubject",
  "sessionId",
  "authorityId",
  "authorityVersion",
]) {
  test(`factor ${field} must match verified session`, async () => {
    const result = await verify(o => {
      o.factors[field] = field === "authorityVersion"
        ? 2
        : "different-identity";
    });

    assert.equal(result.status, "DENIED");
  });
}

test("factor evidence cannot cross credential bindings", async () => {
  const result = await verify(o => {
    o.factors.binding.credentialFingerprint = "a".repeat(64);
  });

  assert.equal(result.status, "DENIED");
});

test("factor evidence cannot cross evaluation bindings", async () => {
  const result = await verify(o => {
    o.factors.binding.evaluatedAt =
      "2026-12-06T17:59:59.000Z";
  });

  assert.equal(result.status, "DENIED");
});

test("session evidence cannot cross credential bindings", async () => {
  const result = await verify(o => {
    o.session.binding.credentialFingerprint = "b".repeat(64);
  });

  assert.equal(result.status, "DENIED");
});

test("expired provider session denies despite recent factors", async () => {
  const result = await verify(o => {
    o.session.freshUntil = now;
  });

  assert.equal(result.status, "DENIED");
});

test("revoked provider session denies despite recent factors", async () => {
  const result = await verify(o => {
    o.status = "DENIED";
  });

  assert.equal(result.status, "DENIED");
});

test("non-human session cannot establish privileged evidence", async () => {
  const result = await verify(o => {
    o.session.actorKind = "SERVICE";
  });

  assert.equal(result.status, "DENIED");
});

test("credentials and arbitrary upstream claims are not retained", async () => {
  const result = await verify(o => {
    o.session.credential = credential;
    o.session.allowed = true;
    o.session.permission = "permission.manage";
    o.factors.secret = "synthetic-sensitive-value";
  });

  assert.equal(result.status, "EVIDENCE_VALID");

  const serialized = JSON.stringify(result);

  assert.equal(serialized.includes(credential), false);
  assert.equal(serialized.includes("synthetic-sensitive-value"), false);
  assert.equal(Object.hasOwn(result.evidence, "allowed"), false);
  assert.equal(Object.hasOwn(result.evidence, "permission"), false);
  assert.equal(Object.hasOwn(result.evidence, "factors"), false);
});

test("returned evidence and binding are immutable", async () => {
  const result = await verify();

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(Object.isFrozen(result.evidence), true);
  assert.equal(Object.isFrozen(result.evidence.binding), true);
});