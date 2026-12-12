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
  register: vi.fn(),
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
    registerCommunityMember: mocks.register,
  }),
);

import {
  createProductionFounderDashboardHandler,
} from "../../lib/foundation/founder-registration-production.ts";

const origin = "https://example.invalid";
const issuer = "https://clerk.example.invalid";

const { publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const key = {
  ...publicKey.export({ format: "jwk" }),
  kid: "synthetic_dashboard_key",
  alg: "RS256",
  use: "sig",
};

const credential = Buffer.from(JSON.stringify({
  alg: "RS256",
  typ: "JWT",
  cat: "cl_B7d4PD111AAA",
  kid: key.kid,
})).toString("base64url") + ".payload.signature";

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
    sub: config.founderProviderSubject,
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

  const row = {
    callsign: "SyntheticFounder",
    memberNumber: 1n,
    assignedAt: new Date("2026-12-01T12:00:00.000Z"),
    role: "ADMIN",
    email: "private@example.invalid",
  };

  mocks.verifyToken.mockResolvedValue(claims);
  mocks.getUser.mockResolvedValue(user);
  mocks.getSession.mockResolvedValue(session);

  const db = {
    $queryRaw: vi.fn(async () => [row]),
  };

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
    row,
    db,
    admission,
    network,
    handler: createProductionFounderDashboardHandler(
      db, admission, config,
    ),
  };
}

function request(headers = {}) {
  return new Request(origin + "/dashboard", {
    method: "POST",
    headers: {
      origin,
      authorization: "Bearer " + credential,
      ...headers,
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("production founder dashboard assembly", () => {
  it("connects the founder to the canonical private dashboard", async () => {
    const f = fixture();
    const response = await f.handler(request());

    expect(response.status).toBe(200);

    expect(await response.json()).toEqual({
      status: "AVAILABLE",
      dashboard: {
        callsign: "SyntheticFounder",
        membershipNumber: "000001",
        membershipRecognition: "FOUNDING_MEMBER",
        membershipSince: f.row.assignedAt.toISOString(),
      },
    });

    expect(f.network).toHaveBeenCalledTimes(2);
    expect(mocks.verifyToken).toHaveBeenCalledOnce();
    expect(mocks.getUser).toHaveBeenCalledWith(f.claims.sub);
    expect(mocks.getSession).toHaveBeenCalledWith(f.claims.sid);

    expect(f.db.$queryRaw.mock.calls[0].slice(1))
      .toEqual(["clerk.issuer.a0732f552722eb101216bf75f1c5d219f012527be419a0b66a19dc1b3d8fd40e", f.claims.sub, "fafo"]);

    expect(mocks.register).not.toHaveBeenCalled();

    expect(response.headers.get("cache-control"))
      .toBe("private, no-store, max-age=0");
  });

  it("does not expose the dashboard to another verified subject", async () => {
    const f = fixture();

    f.claims.sub = "user_other_member";
    f.user.id = f.claims.sub;
    f.session.userId = f.claims.sub;

    expect((await f.handler(request())).status).toBe(403);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects revoked provider sessions", async () => {
    const f = fixture();
    f.session.status = "revoked";

    expect((await f.handler(request())).status).toBe(403);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects expired provider sessions", async () => {
    const f = fixture();
    f.session.expireAt = Date.now() - 1000;

    expect((await f.handler(request())).status).toBe(403);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects unverified primary email", async () => {
    const f = fixture();
    f.user.emailAddresses[0].verification.status =
      "unverified";

    expect((await f.handler(request())).status).toBe(403);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects a mismatched production issuer", async () => {
    const f = fixture();
    f.claims.iss = "https://other.example.invalid";

    expect((await f.handler(request())).status).toBe(403);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("fails closed on production signing-key mismatch", async () => {
    const f = fixture();

    f.network
      .mockResolvedValueOnce(Response.json({ keys: [key] }))
      .mockResolvedValueOnce(Response.json({
        keys: [{ ...key, e: "Aw" }],
      }));

    expect((await f.handler(request())).status).toBe(503);
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("does not create a member when persistence returns no membership", async () => {
    const f = fixture();
    f.db.$queryRaw.mockResolvedValue([]);

    expect((await f.handler(request())).status).toBe(403);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("enforces separate dashboard admission before provider access", async () => {
    const f = fixture();
    f.admission.admit.mockResolvedValue("LIMIT");

    expect((await f.handler(request())).status).toBe(429);
    expect(f.network).not.toHaveBeenCalled();
    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests before provider access", async () => {
    const f = fixture();

    expect((await f.handler(request({
      origin: "https://other.example.invalid",
    }))).status).toBe(403);

    expect(f.network).not.toHaveBeenCalled();
  });

  it("fails closed without dashboard admission", async () => {
    const f = fixture();

    const handler = createProductionFounderDashboardHandler(
      f.db, undefined, f.config,
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.network).not.toHaveBeenCalled();
  });

  it.each([
    ["environment", "development"],
    ["registrationPhase", "PUBLIC_OPEN"],
    ["registrationPhase", "CLOSED"],
  ])("rejects unapproved commissioning configuration %s", async (field, value) => {
    const f = fixture();

    const handler = createProductionFounderDashboardHandler(
      f.db,
      f.admission,
      { ...f.config, [field]: value },
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.network).not.toHaveBeenCalled();
  });

  it("requires fresh authentication on every dashboard request", async () => {
    const f = fixture();

    expect((await f.handler(request())).status).toBe(200);

    f.session.status = "revoked";

    expect((await f.handler(request())).status).toBe(403);

    expect(mocks.verifyToken).toHaveBeenCalledTimes(2);
    expect(f.db.$queryRaw).toHaveBeenCalledOnce();
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("contains provider outages without private data disclosure", async () => {
    const f = fixture();

    f.network.mockRejectedValue(
      new Error("private provider details"),
    );

    const response = await f.handler(request());

    expect(response.status).toBe(503);
    expect(await response.json())
      .toEqual({ status: "UNAVAILABLE" });

    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });
});