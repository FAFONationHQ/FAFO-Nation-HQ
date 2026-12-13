import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createDb: vi.fn(),
  createService: vi.fn(),
}));

vi.mock("@prisma/client", () => ({
  PrismaClient: class {
    constructor(options) {
      mocks.createDb(options);
    }
  },
}));

vi.mock("../../lib/foundation/community-account-routes.ts", () => ({
  createCommunityAccountRoutes: () => ({
    registration: vi.fn(),
    dashboard: vi.fn(),
  }),
}));

vi.mock("../../lib/foundation/founder-webauthn-service.ts", () => ({
  createFounderWebAuthnService: (db, config, digest) => {
    mocks.createService(db, config, digest);
    return {
      enrollment: Boolean(digest),
      subject: config.founderProviderSubject,
    };
  },
}));

vi.mock("../../lib/foundation/founder-webauthn-request.ts", () => ({
  createFounderWebAuthnRequestHandler: service => async () =>
    Response.json(service ?? { closed: true }),
}));

vi.mock("../../lib/foundation/community-member-dashboard-admission.ts", () => ({
  createCommunityMemberDashboardAdmission: () => ({
    admit: async () => "ALLOW",
  }),
}));

const valid = {
  NODE_ENV: "production",
  VERCEL_ENV: "production",
  NRDC_FOUNDER_COMMISSIONING: "FOUNDER_ONLY",
  NRDC_FOUNDER_DATABASE_URL:
    "postgresql://fafo_founder_runtime:synthetic@ep-snowy-haze-att2xcla.c-9.us-east-1.aws.neon.tech/neondb?schema=public&sslmode=require&sslaccept=strict&channel_binding=require",
  NRDC_FOUNDER_SUBJECT: "user_synthetic_founder",
  NRDC_FOUNDER_CLERK_PUBLIC_KEY:
    "pk_live_" + Buffer.from("clerk.fafonationhq.com$").toString("base64"),
  NRDC_FOUNDER_CLERK_SECRET_KEY: "sk_live_SYNTHETIC_ONLY",
  NRDC_FOUNDER_SECURITY: "ENROLLMENT",
  NRDC_FOUNDER_ENROLLMENT_DIGEST: "a".repeat(64),
};

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

afterEach(() => vi.unstubAllEnvs());

async function setup() {
  const { productionFounderSecurity } = await import(
    "../../lib/foundation/founder-deployment.ts"
  );

  for (const [key, value] of Object.entries(valid)) {
    vi.stubEnv(key, value);
  }

  return async () => {
    const response = await productionFounderSecurity(
      new Request("https://www.fafonationhq.com/api/community/founder-security", {
        method: "POST",
      }),
    );
    return response.json();
  };
}

describe("founder security configuration continuity", () => {
  it("removes enrollment authority immediately in verification-only mode", async () => {
    const request = await setup();

    expect(await request()).toMatchObject({ enrollment: true });

    vi.stubEnv("NRDC_FOUNDER_SECURITY", "VERIFY_ONLY");

    expect(await request()).toMatchObject({ enrollment: false });
    expect(mocks.createService.mock.calls[1][2]).toBeUndefined();
    expect(mocks.createDb).toHaveBeenCalledTimes(1);

    vi.stubEnv("NRDC_FOUNDER_SECURITY", "CLOSED");
    expect(await request()).toEqual({ closed: true });

    vi.stubEnv("NRDC_FOUNDER_SECURITY", "ENROLLMENT");
    vi.stubEnv("NRDC_FOUNDER_ENROLLMENT_DIGEST", "invalid");
    expect(await request()).toEqual({ closed: true });

    expect(mocks.createService).toHaveBeenCalledTimes(2);
  });

  it("rebinds changed founder identity and enrollment configuration", async () => {
    const request = await setup();

    expect(await request()).toMatchObject({
      subject: "user_synthetic_founder",
    });

    vi.stubEnv("NRDC_FOUNDER_SUBJECT", "user_synthetic_replacement");
    vi.stubEnv("NRDC_FOUNDER_ENROLLMENT_DIGEST", "b".repeat(64));

    expect(await request()).toMatchObject({
      subject: "user_synthetic_replacement",
    });

    expect(mocks.createService.mock.calls[1][2]).toBe("b".repeat(64));
    expect(mocks.createDb).toHaveBeenCalledTimes(1);
  });

  it("fails closed rather than using a stale database binding", async () => {
    const request = await setup();

    expect(await request()).toMatchObject({ enrollment: true });

    vi.stubEnv(
      "NRDC_FOUNDER_DATABASE_URL",
      valid.NRDC_FOUNDER_DATABASE_URL.replace(
        ":synthetic@", ":synthetic_changed@",
      ),
    );

    expect(await request()).toEqual({ closed: true });
    expect(mocks.createDb).toHaveBeenCalledTimes(1);
    expect(mocks.createService).toHaveBeenCalledTimes(1);
  });
});