import assert from "node:assert/strict";
import { test } from "vitest";
import {
  validateVerifiedSessionEvidence,
  unavailableSessionVerificationAuthority,
} from "../../lib/foundation/verified-session-evidence.ts";

const credential = "synthetic-session-credential";
const evaluatedAt = "2026-12-05T20:00:00.000Z";

function verified(query, overrides = {}) {
  return {
    status: "VERIFIED",
    actorKind: "HUMAN",
    provider: "synthetic-provider",
    providerSubject: "provider-subject",
    sessionId: "session-a",
    verificationReference: "verification-a",
    authorityId: "session-authority",
    authorityVersion: 1,
    authenticatedAt: "2026-12-05T19:50:00.000Z",
    verifiedAt: "2026-12-05T19:59:00.000Z",
    freshUntil: "2026-12-05T20:01:00.000Z",
    binding: { ...query.binding },
    ...overrides,
  };
}

const provider = overrides => ({
  async verify(query) {
    return verified(query, overrides);
  },
});

test("exact verified session evidence is retained", async () => {
  const result = await validateVerifiedSessionEvidence(
    credential, evaluatedAt, provider(),
  );

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.providerSubject, "provider-subject");
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.evidence));
  assert.ok(Object.isFrozen(result.evidence.binding));
  assert.equal(
    JSON.stringify(result).includes(credential),
    false,
  );
});

for (const [field, value] of [
  ["actorKind", "SERVICE"],
  ["provider", "INVALID PROVIDER"],
  ["providerSubject", ""],
  ["sessionId", ""],
  ["verificationReference", ""],
  ["authorityId", ""],
  ["authorityVersion", -1],
  ["authorityVersion", 1.5],
  ["authenticatedAt", "2026-12-05T19:59:30.000Z"],
  ["verifiedAt", "2026-12-05T20:00:01.000Z"],
  ["freshUntil", evaluatedAt],
  ["freshUntil", "2026-12-05T19:59:59.000Z"],
  ["verifiedAt", "2026-02-30T00:00:00.000Z"],
]) {
  test(`reject invalid session ${field}: ${value}`, async () => {
    const result = await validateVerifiedSessionEvidence(
      credential, evaluatedAt, provider({ [field]: value }),
    );
    assert.equal(result.status, "INVALID");
  });
}

for (const value of [
  null,
  "",
  " ",
  " leading",
  "trailing ",
  "embedded\nnewline",
  "x".repeat(16385),
]) {
  test(`reject invalid credential: ${String(value).slice(0, 20)}`, async () => {
    let calls = 0;

    const result = await validateVerifiedSessionEvidence(
      value, evaluatedAt, {
        async verify(query) {
          calls++;
          return verified(query);
        },
      },
    );

    assert.equal(result.status, "INVALID");
    assert.equal(calls, 0);
  });
}

test("missing verifier fails closed", async () => {
  assert.equal(
    (await validateVerifiedSessionEvidence(
      credential, evaluatedAt,
    )).status,
    "UNAVAILABLE",
  );
});

test("default verifier fails closed", async () => {
  assert.equal(
    (await validateVerifiedSessionEvidence(
      credential, evaluatedAt,
      unavailableSessionVerificationAuthority,
    )).status,
    "UNAVAILABLE",
  );
});

test("explicit denial is preserved", async () => {
  assert.equal(
    (await validateVerifiedSessionEvidence(
      credential, evaluatedAt, {
        async verify() { return { status: "DENIED" }; },
      },
    )).status,
    "DENIED",
  );
});

test("verifier failure is unavailable", async () => {
  assert.equal(
    (await validateVerifiedSessionEvidence(
      credential, evaluatedAt, {
        async verify() { throw new Error("unavailable"); },
      },
    )).status,
    "UNAVAILABLE",
  );
});

test("malformed verification cannot authenticate", async () => {
  assert.equal(
    (await validateVerifiedSessionEvidence(
      credential, evaluatedAt, {
        async verify() { return { status: "VERIFIED" }; },
      },
    )).status,
    "INVALID",
  );
});

test("invalid evaluation time prevents verification", async () => {
  let calls = 0;

  const result = await validateVerifiedSessionEvidence(
    credential, "yesterday", {
      async verify(query) {
        calls++;
        return verified(query);
      },
    },
  );

  assert.equal(result.status, "INVALID");
  assert.equal(calls, 0);
});

test("evidence for another credential is rejected", async () => {
  const first = await validateVerifiedSessionEvidence(
    credential, evaluatedAt, provider(),
  );

  const second = await validateVerifiedSessionEvidence(
    "different-credential", evaluatedAt, {
      async verify() { return first.evidence; },
    },
  );

  assert.equal(second.status, "INVALID");
});

test("evidence for another evaluation time is rejected", async () => {
  const first = await validateVerifiedSessionEvidence(
    credential, evaluatedAt, provider(),
  );

  const second = await validateVerifiedSessionEvidence(
    credential, "2026-12-05T20:00:01.000Z", {
      async verify() { return first.evidence; },
    },
  );

  assert.equal(second.status, "INVALID");
});

test("provider mutation cannot alter retained evidence", async () => {
  let decision;

  const result = await validateVerifiedSessionEvidence(
    credential, evaluatedAt, {
      async verify(query) {
        assert.ok(Object.isFrozen(query));
        assert.ok(Object.isFrozen(query.binding));
        decision = verified(query);
        return decision;
      },
    },
  );

  decision.providerSubject = "changed";
  decision.binding.credentialFingerprint = "changed";

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.providerSubject, "provider-subject");
  assert.notEqual(
    result.evidence.binding.credentialFingerprint,
    "changed",
  );
});

test("session evidence does not confer member or tenant authority", async () => {
  const result = await validateVerifiedSessionEvidence(
    credential, evaluatedAt, provider({
      credential,
      memberId: "fabricated-member",
      tenantId: "fabricated-tenant",
      permissions: ["permission.manage"],
      authorization: { allowed: true },
    }),
  );

  assert.equal(result.status, "EVIDENCE_VALID");

  for (const field of [
    "credential",
    "memberId",
    "tenantId",
    "permissions",
    "authorization",
  ]) {
    assert.equal(Object.hasOwn(result.evidence, field), false);
  }

  assert.equal(Object.hasOwn(result, "allowed"), false);
});