import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  sign,
} from "node:crypto";

import {
  test,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
} from "vitest";

import {
  createPrivilegedSessionVerificationAuthority,
} from "../../lib/foundation/privileged-session-verification.ts";

import {
  validateVerifiedSessionEvidence,
} from "../../lib/foundation/verified-session-evidence.ts";

const issuer =
  "https://synthetic.clerk.accounts.dev";

const origin = "http://localhost:4319";

const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const wrongKeys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const config = {
  environment: "development",
  secretKey: "sk_test_synthetic_stage9r",
  jwtKey: keys.publicKey.export({
    type: "spki",
    format: "pem",
  }),
  issuer,
  authorizedParties: [origin],
  authorityId: "synthetic-clerk-authority",
  authorityVersion: 1,
  maximumTokenLifetimeSeconds: 60,
};

const fetchMock = vi.fn();

let createAuthority;

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchMock);

  const authorityModule = await import(
    "../../lib/foundation/clerk-development-authority.ts"
  );

  createAuthority =
    authorityModule.createClerkDevelopmentAuthority;
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  fetchMock.mockReset();
});

function fixture() {
  const now = Date.now();
  const iat = Math.floor(now / 1000) - 1;

  const claims = {
    iss: issuer,
    azp: origin,
    v: 2,
    sub: "user_synthetic",
    sid: "sess_synthetic",
    jti: "synthetic-composition",
    iat,
    exp: iat + 60,
    nbf: iat - 5,
    fva: [1, 0],
  };

  const session = {
    object: "session",
    id: claims.sid,
    user_id: claims.sub,
    client_id: "client_synthetic",
    status: "active",
    actor: null,
    expire_at: now + 3600000,
    abandon_at: now + 1800000,
    created_at: now - 300000,
    updated_at: now,
    last_active_at: now,
  };

  return {
    now,
    claims,
    session,
    evaluatedAt: new Date(now).toISOString(),
  };
}

function respond(session) {
  fetchMock.mockImplementation(async () => {
    return new Response(
      JSON.stringify(session),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      },
    );
  });
}

function credential(
  claims,
  category = "cl_B7d4PD111AAA",
  key = keys.privateKey,
) {
  const encode = value =>
    Buffer.from(
      JSON.stringify(value),
    ).toString("base64url");

  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: "synthetic-composition-key",
    cat: category,
  };

  const content =
    `${encode(header)}.${encode(claims)}`;

  const signature = sign(
    "RSA-SHA256",
    Buffer.from(content),
    key,
  ).toString("base64url");

  return `${content}.${signature}`;
}

function verifier(
  configuration = config,
) {
  return createPrivilegedSessionVerificationAuthority(
    createAuthority(configuration),
    {
      maximumFirstFactorAgeMs: 300000,
      maximumSecondFactorAgeMs: 120000,
    },
  );
}

async function verify(f, authority = verifier()) {
  return validateVerifiedSessionEvidence(
    credential(f.claims),
    f.evaluatedAt,
    authority,
  );
}

test("actual SDK and simulated provider establish bounded evidence", async () => {
  const f = fixture();

  respond(f.session);

  const result = await verify(f);

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.equal(result.evidence.provider, "clerk");
  assert.equal(
    result.evidence.sessionId,
    f.claims.sid,
  );

  assert.equal(
    fetchMock.mock.calls.length,
    1,
  );

  const request = fetchMock.mock.calls[0][0];

  const url = new URL(
    typeof request === "string"
      ? request
      : request.url ?? request.href,
  );

  assert.equal(url.origin, "https://api.clerk.com");
  assert.equal(
    url.pathname,
    "/v1/sessions/sess_synthetic",
  );

  assert.equal(
    JSON.stringify(result).includes(config.secretKey),
    false,
  );
});

test("revocation is observed on the next request", async () => {
  const f = fixture();
  const authority = verifier();

  respond(f.session);

  assert.equal(
    (await verify(f, authority)).status,
    "EVIDENCE_VALID",
  );

  respond({
    ...f.session,
    status: "revoked",
  });

  assert.equal(
    (await verify(f, authority)).status,
    "DENIED",
  );

  assert.equal(fetchMock.mock.calls.length, 2);
});

for (const [label, change] of [
  [
    "expired provider session",
    f => { f.session.expire_at = f.now - 1; },
  ],
  [
    "abandoned provider session",
    f => { f.session.abandon_at = f.now - 1; },
  ],
  [
    "mismatched provider user",
    f => { f.session.user_id = "user_other"; },
  ],
  [
    "impersonated provider session",
    f => { f.session.actor = { sub: "user_other" }; },
  ],
  [
    "malformed provider deadline",
    f => { f.session.expire_at = "invalid"; },
  ],
]) {
  test(`${label} cannot establish authority`, async () => {
    const f = fixture();

    change(f);
    respond(f.session);

    assert.equal(
      (await verify(f)).status,
      "DENIED",
    );
  });
}

test("provider deadline caps verified session freshness", async () => {
  const f = fixture();

  f.session.expire_at = f.now + 15000;

  respond(f.session);

  const result = await verify(f);

  assert.equal(result.status, "EVIDENCE_VALID");

  assert.equal(
    result.evidence.freshUntil,
    new Date(f.session.expire_at).toISOString(),
  );
});

test("provider outage cannot establish authority", async () => {
  const f = fixture();

  fetchMock.mockRejectedValue(
    new Error("Synthetic provider outage"),
  );

  assert.equal(
    (await verify(f)).status,
    "UNAVAILABLE",
  );
});

test("template credential cannot reach provider", async () => {
  const f = fixture();

  const result = await validateVerifiedSessionEvidence(
    credential(f.claims, "cl_B7d4PD222AAA"),
    f.evaluatedAt,
    verifier(),
  );

  assert.equal(result.status, "DENIED");
  assert.equal(fetchMock.mock.calls.length, 0);
});

test("incorrect signature cannot reach provider", async () => {
  const f = fixture();

  const result = await validateVerifiedSessionEvidence(
    credential(
      f.claims,
      "cl_B7d4PD111AAA",
      wrongKeys.privateKey,
    ),
    f.evaluatedAt,
    verifier(),
  );

  assert.equal(result.status, "DENIED");
  assert.equal(fetchMock.mock.calls.length, 0);
});

for (const [label, changes] of [
  ["production environment", { environment: "production" }],
  ["production secret key", { secretKey: "sk_live_synthetic" }],
  ["invalid verification key", { jwtKey: "invalid" }],
  ["invalid issuer", { issuer: "https://other.example" }],
  ["invalid origin", { authorizedParties: ["http://other.example"] }],
]) {
  test(`${label} fails closed`, async () => {
    const f = fixture();

    const authority = verifier({
      ...config,
      ...changes,
    });

    assert.equal(
      (await verify(f, authority)).status,
      "UNAVAILABLE",
    );

    assert.equal(fetchMock.mock.calls.length, 0);
  });
}

test("configuration mutation cannot change established issuer or origins", async () => {
  const f = fixture();

  const mutable = {
    ...config,
    authorizedParties: [...config.authorizedParties],
  };

  const authority = verifier(mutable);

  mutable.issuer = "https://other.example";
  mutable.authorizedParties[0] =
    "https://other.example";

  respond(f.session);

  assert.equal(
    (await verify(f, authority)).status,
    "EVIDENCE_VALID",
  );
});

test("actual SDK verifies a signed session without jti", async () => {
  const f = fixture();
  delete f.claims.jti;

  respond(f.session);

  const result = await verify(f);

  assert.equal(result.status, "EVIDENCE_VALID");
  assert.match(
    result.evidence.verificationReference,
    /^[a-f0-9]{64}$/,
  );
  assert.equal(fetchMock.mock.calls.length, 1);
});

test("missing jti cannot bypass stale MFA restrictions", async () => {
  const f = fixture();
  delete f.claims.jti;

  f.claims.fva = [66, 65];

  respond(f.session);

  const result = await verify(f);

  assert.equal(result.status, "DENIED");
});
