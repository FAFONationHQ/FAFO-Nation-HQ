import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  enrollmentOptions: vi.fn(),
  verifyEnrollment: vi.fn(),
}));

vi.mock("../../lib/foundation/founder-registration-production.ts", () => ({
  createProductionFounderFirstFactorAuthority: () => ({
    verify: mocks.verify,
  }),
}));

vi.mock("../../lib/foundation/founder-webauthn.ts", () => ({
  founderEnrollmentOptions: mocks.enrollmentOptions,
  founderAuthenticationOptions: vi.fn(),
  verifyFounderEnrollment: mocks.verifyEnrollment,
  verifyFounderAuthentication: vi.fn(),
}));

import { createFounderWebAuthnService } from "../../lib/foundation/founder-webauthn-service.ts";

const start = Date.parse("2026-12-13T20:00:00Z");
const code = "a".repeat(64);
const digest = createHash("sha256").update(code).digest("hex");

const owner = {
  identityId: "test-identity",
  membershipId: "test-membership",
  memberId: "test-member",
  tenantId: "test-tenant",
};

function factor(overrides = {}) {
  return {
    status: "FIRST_FACTOR_VERIFIED",
    provider: "test-provider",
    providerSubject: "user_test",
    tenantId: owner.tenantId,
    sessionId: "sess_test",
    firstFactorVerifiedAt: new Date(start - 60000).toISOString(),
    freshUntil: new Date(start + 240000).toISOString(),
    verificationReference: "synthetic-verification",
    ...overrides,
  };
}

function harness() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([owner]),
    founderWebAuthnCredential: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([]),
    },
    founderWebAuthnChallenge: {
      findUnique: vi.fn().mockResolvedValue({
        ...owner,
        purpose: "ENROLL",
        sessionId: "sess_test",
        challenge: "a".repeat(43),
        createdAt: new Date(start),
        expiresAt: new Date(start + 120000),
        consumedAt: null,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };

  const db = {
    $transaction: vi.fn(async callback => callback(tx)),
  };

  return {
    tx,
    db,
    service: createFounderWebAuthnService(db, {}, digest),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  vi.resetAllMocks();

  mocks.verify.mockResolvedValue(factor());
  mocks.enrollmentOptions.mockResolvedValue({
    challenge: "a".repeat(43),
  });
  mocks.verifyEnrollment.mockResolvedValue({
    id: "dGVzdC1jcmVkZW50aWFs",
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
  });
});

afterEach(() => vi.useRealTimers());

describe("founder authentication freshness", () => {
  it.each([
    { firstFactorVerifiedAt: "invalid" },
    { freshUntil: "invalid" },
    { firstFactorVerifiedAt: new Date(start + 1).toISOString() },
    { firstFactorVerifiedAt: new Date(start - 300000).toISOString() },
    { freshUntil: new Date(start).toISOString() },
  ])("rejects invalid or stale evidence: %j", async overrides => {
    mocks.verify.mockResolvedValue(factor(overrides));
    const { service, db } = harness();

    expect((await service.begin("token", "ENROLL", code)).status)
      .toBe("DENIED");
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects evidence that becomes future-dated during execution", async () => {
    const { service, tx } = harness();

    tx.$queryRaw.mockImplementation(async () => {
      vi.setSystemTime(start - 61000);
      return [owner];
    });

    expect((await service.begin("token", "ENROLL", code)).status)
      .toBe("DENIED");
    expect(tx.founderWebAuthnChallenge.upsert).not.toHaveBeenCalled();
  });

  it("rejects enrollment that expires during cryptographic verification", async () => {
    const { service, tx } = harness();

    mocks.verifyEnrollment.mockImplementation(async () => {
      vi.setSystemTime(start + 120000);
      return {
        id: "dGVzdC1jcmVkZW50aWFs",
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
      };
    });

    expect((await service.finish("token", "ENROLL", {}, code)).status)
      .toBe("DENIED");
    expect(tx.founderWebAuthnCredential.create).not.toHaveBeenCalled();
  });

  it("rejects enrollment that expires during persistence", async () => {
    const { service, tx } = harness();

    tx.founderWebAuthnCredential.create.mockImplementation(async () => {
      vi.setSystemTime(start + 120000);
      return {};
    });

    expect((await service.finish("token", "ENROLL", {}, code)).status)
      .toBe("UNAVAILABLE");
  });

  it("preserves timely authorized enrollment", async () => {
    const { service, tx } = harness();

    expect((await service.finish("token", "ENROLL", {}, code)).status)
      .toBe("ENROLLED");
    expect(tx.founderWebAuthnCredential.create).toHaveBeenCalledTimes(1);
  });
});