import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  createClerkSessionObservationAuthority,
} from "../../lib/foundation/clerk-session-observation.ts";

import {
  createPrivilegedSessionVerificationAuthority,
} from "../../lib/foundation/privileged-session-verification.ts";

import {
  validateVerifiedSessionEvidence,
} from "../../lib/foundation/verified-session-evidence.ts";

const credential = "synthetic-clerk-token";

const configuration = Object.freeze({
  issuer: "https://synthetic.clerk.accounts.dev",
  authorizedParties: ["http://localhost:4319"],
  authorityId: "synthetic-clerk-authority",
  authorityVersion: 1,
  maximumTokenLifetimeSeconds: 60,
});

function fixture() {
  const evaluatedAt = new Date().toISOString();
  const iat = Math.floor(Date.parse(evaluatedAt) / 1000) - 1;

  const claims = {
    iss: configuration.issuer,
    azp: configuration.authorizedParties[0],
    v: 2,
    sub: "user_synthetic",
    sid: "sess_synthetic",
    jti: "synthetic-token-reference",
    iat,
    exp: iat + 60,
    nbf: iat - 5,
    fva: [1, 0],
  };

  const session = {
    status: "active",
    id: claims.sid,
    userId: claims.sub,
    actor: null,
  };

  const transport = {
    verifyToken: vi.fn(async () => ({
      status: "VERIFIED",
      claims,
    })),
    readSession: vi.fn(async () => session),
  };

  return { claims, session, transport, evaluatedAt };
}

async function verify(f, config = configuration) {
  const upstream = createClerkSessionObservationAuthority(
    f.transport,
    config,
  );

  const authority =
    createPrivilegedSessionVerificationAuthority(
      upstream,
      {
        maximumFirstFactorAgeMs: 300000,
        maximumSecondFactorAgeMs: 120000,
      },
    );

  return validateVerifiedSessionEvidence(
    credential,
    f.evaluatedAt,
    authority,
  );
}

test("verified Clerk token and active session establish bounded MFA evidence", async () => {
  const f = fixture();

  const result = await verify(f);

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.provider, "clerk");

  assert.equal(
    result.evidence.providerSubject,
    f.claims.sub,
  );

  assert.equal(
    result.evidence.authenticatedAt,
    new Date(f.claims.iat * 1000 - 120000).toISOString(),
  );

  assert.equal(
    result.evidence.freshUntil,
    new Date(f.claims.exp * 1000).toISOString(),
  );

  assert.deepEqual(
    f.transport.verifyToken.mock.calls,
    [[credential]],
  );

  assert.deepEqual(
    f.transport.readSession.mock.calls,
    [[f.claims.sid]],
  );

  assert.equal(
    JSON.stringify(result).includes(credential),
    false,
  );
});

const invalidClaims = [
  ["wrong issuer", c => { c.iss = "https://other.example"; }],
  ["wrong origin", c => { c.azp = "https://other.example"; }],
  ["missing origin", c => { delete c.azp; }],
  ["obsolete token version", c => { c.v = 1; }],
  ["expired token", c => { c.exp = c.iat; }],
  ["future issuance", c => { c.iat += 120; }],
  ["future validity", c => { c.nbf += 120; }],
  ["missing factor evidence", c => { delete c.fva; }],
  ["unverified second factor", c => { c.fva = [1, -1]; }],
  ["malformed factor age", c => { c.fva = [1, 0.5]; }],
  ["impersonation", c => { c.act = { sub: "other" }; }],
  ["pending session", c => { c.sts = "pending"; }],
  ["malformed token reference", c => { c.jti = ""; }],
  ["invalid session identity", c => { c.sid = "invalid"; }],
  ["excessive token lifetime", c => { c.exp += 3600; }],
];

for (const [name, mutate] of invalidClaims) {
  test(`${name} is denied before provider session lookup`, async () => {
    const f = fixture();

    mutate(f.claims);

    assert.equal((await verify(f)).status, "DENIED");
    assert.equal(
      f.transport.readSession.mock.calls.length,
      0,
    );
  });
}

const invalidSessions = [
  ["revoked session", s => { s.status = "revoked"; }],
  ["wrong session", s => { s.id = "sess_other"; }],
  ["wrong user", s => { s.userId = "user_other"; }],
  ["impersonated session", s => { s.actor = {}; }],
];

for (const [name, mutate] of invalidSessions) {
  test(`${name} is denied despite verified token`, async () => {
    const f = fixture();

    mutate(f.session);

    assert.equal((await verify(f)).status, "DENIED");
  });
}

test("signature verification failure cannot reach session lookup", async () => {
  const f = fixture();

  f.transport.verifyToken.mockResolvedValue({
    status: "DENIED",
  });

  assert.equal((await verify(f)).status, "DENIED");

  assert.equal(
    f.transport.readSession.mock.calls.length,
    0,
  );
});

test("provider lookup failure is unavailable", async () => {
  const f = fixture();

  f.transport.readSession.mockRejectedValue(
    new Error("Synthetic provider outage"),
  );

  assert.equal(
    (await verify(f)).status,
    "UNAVAILABLE",
  );
});

test("missing authorized origin configuration fails closed", async () => {
  const f = fixture();

  const result = await verify(f, {
    ...configuration,
    authorizedParties: [],
  });

  assert.equal(result.status, "UNAVAILABLE");

  assert.equal(
    f.transport.verifyToken.mock.calls.length,
    0,
  );
});

test("verified credentials without jti receive stable credential-bound references", async () => {
  const f = fixture();
  delete f.claims.jti;

  const authority = createPrivilegedSessionVerificationAuthority(
    createClerkSessionObservationAuthority(
      f.transport,
      configuration,
    ),
    {
      maximumFirstFactorAgeMs: 300000,
      maximumSecondFactorAgeMs: 120000,
    },
  );

  async function establish(value) {
    const result = await validateVerifiedSessionEvidence(
      value,
      f.evaluatedAt,
      authority,
    );

    assert.equal(result.status, "EVIDENCE_VALID");
    assert.match(
      result.evidence.verificationReference,
      /^[a-f0-9]{64}$/,
    );

    assert.equal(
      JSON.stringify(result).includes(value),
      false,
    );

    return result.evidence.verificationReference;
  }

  const first = await establish("synthetic-credential-a");
  const repeated = await establish("synthetic-credential-a");
  const different = await establish("synthetic-credential-b");

  assert.equal(first, repeated);
  assert.notEqual(first, different);
});
