import { generateKeyPairSync } from "node:crypto";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  verifyToken: vi.fn(),
  getUser: vi.fn(),
  getSession: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@clerk/backend", () => ({
  verifyToken: mocks.verifyToken,
  createClerkClient: () => ({
    users: { getUser: mocks.getUser },
    sessions: { getSession: mocks.getSession },
  }),
}));

vi.mock(
  "../../lib/foundation/community-registration-transaction.ts",
  () => ({
    registerCommunityMember: mocks.transaction,
  }),
);

import {
  createProductionFounderRegistrationHandler,
  createProductionFounderPrivilegedObservationAuthority,
} from "../../lib/foundation/founder-registration-production.ts";

const origin = "https://example.invalid";
const issuer = "https://clerk.example.invalid";
const db = {};

const { publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const key = {
  ...publicKey.export({ format: "jwk" }),
  kid: "synthetic_key",
  alg: "RS256",
  use: "sig",
};

const credential = Buffer.from(JSON.stringify({
  alg: "RS256",
  typ: "JWT",
  cat: "cl_B7d4PD111AAA",
  kid: key.kid,
})).toString("base64url") + ".payload.signature";

const input = {
  callsign: "founder-test",
  birthDate: "1980-01-01",
};

function fixture() {
  const now = Math.floor(Date.now() / 1000);

  const config = {
    environment: "production",
    registrationPhase: "FOUNDER_ONLY",
    issuer,
    applicationOrigin: origin,
    publishableKey: "pk_live_" + Buffer.from(
      "clerk.example.invalid$",
    ).toString("base64"),
    secretKey: "sk_live_SYNTHETIC_TEST_ONLY",
    tenantId: "fafo",
    founderProviderSubject: "user_test_founder",
  };

  const claims = {
    iss: issuer,
    azp: origin,
    v: 2,
    sub: "user_test_founder",
    sid: "sess_test_founder",
    iat: now - 2,
    nbf: now - 2,
    exp: now + 58,
    fva: [0, -1],
  };

  const user = {
    id: claims.sub,
    banned: false,
    locked: false,
    primaryEmailAddressId: "idn_test_email",
    emailAddresses: [{
      id: "idn_test_email",
      emailAddress: "founder@example.invalid",
      verification: { status: "verified" },
    }],
  };

  const session = {
    id: claims.sid,
    userId: claims.sub,
    status: "active",
    actor: null,
    expireAt: Date.now() + 45000,
    abandonAt: Date.now() + 60000,
  };

  mocks.verifyToken.mockResolvedValue(claims);
  mocks.getUser.mockResolvedValue(user);
  mocks.getSession.mockResolvedValue(session);

  const admission = {
    admit: vi.fn(async () => "ALLOW"),
  };

  const network = vi.fn(async () =>
    Response.json({ keys: [key] }),
  );

  vi.stubGlobal("fetch", network);

  return {
    config,
    claims,
    user,
    session,
    admission,
    network,
    handler: createProductionFounderRegistrationHandler(
      db, admission, config,
    ),
  };
}

function request(overrides = {}) {
  return new Request(origin + "/registration", {
    method: "POST",
    headers: {
      origin,
      authorization: "Bearer " + credential,
      "content-type": "application/json",
      ...overrides,
    },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.transaction.mockResolvedValue({
    status: "REGISTERED",
    memberNumber: "1",
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("production founder registration assembly", () => {
  it("connects all existing components to founder provisioning", async () => {
    const f = fixture();
    const response = await f.handler(request());

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      status: "REGISTERED",
      memberNumber: "000001",
    });

    expect(f.network).toHaveBeenCalledTimes(2);

    expect(mocks.verifyToken).toHaveBeenCalledOnce();

    expect(mocks.verifyToken.mock.calls[0][1])
      .toMatchObject({
        issuer,
        authorizedParties: [origin],
        clockSkewInMs: 0,
      });

    expect(mocks.getUser)
      .toHaveBeenCalledWith(f.claims.sub);

    expect(mocks.getSession)
      .toHaveBeenCalledWith(f.claims.sid);

    expect(mocks.transaction).toHaveBeenCalledOnce();

    const args = mocks.transaction.mock.calls[0];

    expect(args[0]).toBe(db);

    expect(args[1].assertion).toMatchObject({
      provider: "clerk.issuer.a0732f552722eb101216bf75f1c5d219f012527be419a0b66a19dc1b3d8fd40e",
      providerSubject: f.claims.sub,
      verifiedEmail: true,
      purpose: "CUSTOMER_AUTHENTICATION",
    });

    expect(Date.parse(args[1].freshUntil))
      .toBe(f.session.expireAt);

    expect(args[2]).toEqual({
      tenantId: "fafo",
      phase: "FOUNDER_ONLY",
      founderProvider: "clerk.issuer.a0732f552722eb101216bf75f1c5d219f012527be419a0b66a19dc1b3d8fd40e",
      founderProviderSubject: f.claims.sub,
    });

    expect(args[3]).toEqual(input);
  });

  it("sends the secret only to the fixed backend endpoint", async () => {
    const f = fixture();

    await f.handler(request());

    const calls = f.network.mock.calls;

    const front = calls.find(
      c => c[0] === issuer + "/.well-known/jwks.json",
    );

    const back = calls.find(
      c => c[0] === "https://api.clerk.com/v1/jwks",
    );

    expect(front[1].headers.Authorization).toBeUndefined();
    expect(back[1].headers.Authorization)
      .toBe("Bearer " + f.config.secretKey);

    expect(front[1].redirect).toBe("error");
    expect(back[1].redirect).toBe("error");
  });

  it("does not contact Clerk for unauthorized origins", async () => {
    const f = fixture();

    expect((await f.handler(request({
      origin: "https://other.example.invalid",
    }))).status).toBe(403);

    expect(f.network).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("blocks limited requests before provider access", async () => {
    const f = fixture();
    f.admission.admit.mockResolvedValue("LIMIT");

    expect((await f.handler(request())).status).toBe(429);
    expect(f.network).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a mismatched signing key pair", async () => {
    const f = fixture();

    f.network
      .mockResolvedValueOnce(Response.json({ keys: [key] }))
      .mockResolvedValueOnce(Response.json({
        keys: [{ ...key, e: "Aw" }],
      }));

    expect((await f.handler(request())).status).toBe(503);
    expect(mocks.verifyToken).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects ambiguous key identifiers", async () => {
    const f = fixture();

    f.network.mockImplementation(async () =>
      Response.json({ keys: [key, key] }),
    );

    expect((await f.handler(request())).status).toBe(503);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("fails closed on provider key endpoint failure", async () => {
    const f = fixture();

    f.network.mockImplementation(async () =>
      new Response(null, { status: 503 }),
    );

    expect((await f.handler(request())).status).toBe(503);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not provision after signature rejection", async () => {
    const f = fixture();

    mocks.verifyToken.mockRejectedValue({
      reason: "token-invalid-signature",
    });

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an issuer mismatch", async () => {
    const f = fixture();
    f.claims.iss = "https://other.example.invalid";

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a revoked session", async () => {
    const f = fixture();
    f.session.status = "revoked";

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an expired provider session", async () => {
    const f = fixture();
    f.session.expireAt = Date.now() - 1000;

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an unverified primary email", async () => {
    const f = fixture();

    f.user.emailAddresses[0].verification.status =
      "unverified";

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a different founder subject", async () => {
    const f = fixture();

    f.claims.sub = "user_test_other";
    f.user.id = f.claims.sub;
    f.session.userId = f.claims.sub;

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not activate using development configuration", async () => {
    const f = fixture();

    const handler = createProductionFounderRegistrationHandler(
      db,
      f.admission,
      { ...f.config, environment: "development" },
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.network).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("fails closed without configuration", async () => {
    const handler =
      createProductionFounderRegistrationHandler();

    expect((await handler(request())).status).toBe(503);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("production founder privileged identity continuity", () => {
  async function verify(f, config = f.config) {
    const { createPrivilegedSessionVerificationAuthority } =
      await import("../../lib/foundation/privileged-session-verification.ts");
    const { validateVerifiedSessionEvidence } =
      await import("../../lib/foundation/verified-session-evidence.ts");

    return validateVerifiedSessionEvidence(
      credential,
      new Date().toISOString(),
      createPrivilegedSessionVerificationAuthority(
        createProductionFounderPrivilegedObservationAuthority(
          config,
          { authorityId: "synthetic-production-mfa", authorityVersion: 1 },
        ),
        {
          maximumFirstFactorAgeMs: 300000,
          maximumSecondFactorAgeMs: 120000,
        },
      ),
    );
  }

  it("resolves ordinary and privileged authentication to one identity", async () => {
    const f = fixture();
    expect((await f.handler(request())).status).toBe(201);
    const ordinary = mocks.transaction.mock.calls[0][1].assertion;

    f.claims.fva = [0, 0];
    const result = await verify(f);

    expect(result.status).toBe("EVIDENCE_VALID");
    expect(result.evidence.provider).toBe(ordinary.provider);
    expect(result.evidence.providerSubject).toBe(ordinary.providerSubject);
    expect(Date.parse(result.evidence.freshUntil))
      .toBeLessThanOrEqual(f.session.expireAt);
    expect(mocks.transaction).toHaveBeenCalledOnce();
  });

  it.each([
    "missing MFA",
    "wrong founder",
    "revoked session",
    "locked user",
    "banned user",
    "wrong issuer",
    "invalid signature",
  ])("denies %s", async scenario => {
    const f = fixture();
    f.claims.fva = [0, 0];

    if (scenario === "missing MFA") f.claims.fva = [0, -1];
    if (scenario === "wrong founder") f.claims.sub = "user_other";
    if (scenario === "revoked session") f.session.status = "revoked";
    if (scenario === "locked user") f.user.locked = true;
    if (scenario === "banned user") f.user.banned = true;
    if (scenario === "wrong issuer") f.claims.iss = "https://other.invalid";
    if (scenario === "invalid signature") {
      mocks.verifyToken.mockRejectedValue({
        reason: "token-invalid-signature",
      });
    }

    expect((await verify(f)).status).toBe("DENIED");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects development configuration", async () => {
    const f = fixture();
    expect((await verify(f, {
      ...f.config, environment: "development",
    })).status).toBe("UNAVAILABLE");
    expect(f.network).not.toHaveBeenCalled();
  });
});

import {
  createProductionFounderFirstFactorAuthority,
} from "../../lib/foundation/founder-registration-production.ts";

describe("independent founder first-factor verification", () => {
  it("recognizes genuine first-factor evidence without claiming MFA", async () => {
    const f = fixture();
    f.claims.fva = [0, -1];
    const result = await createProductionFounderFirstFactorAuthority(
      f.config,
    ).verify(credential);
    expect(result.status).toBe("FIRST_FACTOR_VERIFIED");
    expect(result.sessionId).toBe(f.claims.sid);
    expect(result.providerSubject).toBe(f.claims.sub);
    expect(Date.parse(result.freshUntil)).toBe(f.session.expireAt);
    expect(JSON.stringify(result)).not.toContain(credential);
  });

  it("rejects a revoked session", async () => {
    const f = fixture();
    f.session.status = "revoked";
    expect((await createProductionFounderFirstFactorAuthority(
      f.config,
    ).verify(credential)).status).toBe("DENIED");
  });

  it("rejects a different founder", async () => {
    const f = fixture();
    f.claims.sub = "user_other";
    expect((await createProductionFounderFirstFactorAuthority(
      f.config,
    ).verify(credential)).status).toBe("DENIED");
  });

  it("rejects invalid signatures", async () => {
    const f = fixture();
    mocks.verifyToken.mockRejectedValue({
      reason: "token-invalid-signature",
    });
    expect((await createProductionFounderFirstFactorAuthority(
      f.config,
    ).verify(credential)).status).toBe("DENIED");
  });
});
