import { beforeEach, describe, expect, it, vi } from "vitest";

const { transaction } = vi.hoisted(() => ({
  transaction: vi.fn(),
}));

vi.mock(
  "../../lib/foundation/community-registration-transaction.ts",
  () => ({ registerCommunityMember: transaction }),
);

import {
  createFounderRegistrationService,
} from "../../lib/foundation/founder-registration-service.ts";

const db = {};

function fixture() {
  const policy = {
    tenantId: "fafo",
    phase: "FOUNDER_ONLY",
    founderProvider: "clerk",
    founderProviderSubject: "user_founder_test",
  };

  const input = {
    callsign: "founder-test",
    birthDate: "1980-01-01",
  };

  const evidence = {
    assertion: {
      actorKind: "HUMAN",
      purpose: "CUSTOMER_AUTHENTICATION",
      provider: "clerk",
      providerSubject: "user_founder_test",
      verifiedEmail: true,
      verifiedAt: new Date(Date.now() - 1000).toISOString(),
      verificationReference: "synthetic-founder-test",
    },
    verifiedEmail: "founder@example.invalid",
    freshUntil: new Date(Date.now() + 60000).toISOString(),
  };

  const authority = {
    verify: vi.fn(async () => ({
      status: "VERIFIED",
      evidence,
    })),
  };

  return {
    policy,
    input,
    evidence,
    authority,
    service: createFounderRegistrationService(
      db, authority, policy,
    ),
  };
}

beforeEach(() => {
  transaction.mockReset();
  transaction.mockResolvedValue({
    status: "REGISTERED",
    memberNumber: "1",
  });
});

describe("founder-only registration composition", () => {
  it("uses independently verified evidence and fixed policy", async () => {
    const f = fixture();

    expect(await f.service.register("credential", f.input))
      .toEqual({ status: "REGISTERED", memberNumber: "1" });

    expect(f.authority.verify).toHaveBeenCalledWith("credential");
    expect(transaction).toHaveBeenCalledExactlyOnceWith(
      db, f.evidence, f.policy, f.input,
    );
  });

  it("preserves idempotent registration result", async () => {
    const f = fixture();

    transaction.mockResolvedValue({
      status: "ALREADY_REGISTERED",
      memberNumber: "1",
    });

    expect(await f.service.register("credential", f.input))
      .toEqual({
        status: "ALREADY_REGISTERED",
        memberNumber: "1",
      });
  });

  it("preserves transaction denial", async () => {
    const f = fixture();

    transaction.mockResolvedValue({
      status: "DENIED",
      reason: "FOUNDER_STATE_INVALID",
    });

    expect(await f.service.register("credential", f.input))
      .toEqual({
        status: "DENIED",
        reason: "FOUNDER_STATE_INVALID",
      });
  });

  it.each([
    "CLOSED",
    "PUBLIC_OPEN",
    "INVALID",
  ])("cannot operate with phase %s", async phase => {
    const f = fixture();

    const service = createFounderRegistrationService(
      db,
      f.authority,
      { ...f.policy, phase },
    );

    expect(await service.register("credential", f.input))
      .toMatchObject({ status: "UNAVAILABLE" });

    expect(f.authority.verify).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    "provider",
    "providerSubject",
    "verifiedEmail",
    "evidence",
    "tenantId",
    "phase",
    "memberNumber",
    "role",
    "permissions",
  ])("rejects request-supplied authority field %s", async key => {
    const f = fixture();

    expect(await f.service.register(
      "credential",
      { ...f.input, [key]: "forged" },
    )).toMatchObject({ status: "DENIED" });

    expect(f.authority.verify).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    ["providerSubject", "user_other"],
    ["provider", "other-provider"],
    ["purpose", "PRIVILEGED_EXECUTION"],
    ["actorKind", "SERVICE"],
    ["verifiedEmail", false],
  ])("rejects mismatched verified assertion %s", async (key, value) => {
    const f = fixture();
    f.evidence.assertion[key] = value;

    expect(await f.service.register("credential", f.input))
      .toMatchObject({ status: "DENIED" });

    expect(transaction).not.toHaveBeenCalled();
  });

  it.each(["DENIED", "UNAVAILABLE"])(
    "does not provision when authentication returns %s",
    async status => {
      const f = fixture();

      f.authority.verify.mockResolvedValue({ status });

      expect(await f.service.register("credential", f.input))
        .toMatchObject({ status });

      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects expired evidence before persistence", async () => {
    const f = fixture();

    f.evidence.freshUntil =
      new Date(Date.now() - 500).toISOString();

    expect(await f.service.register("credential", f.input))
      .toMatchObject({ status: "DENIED" });

    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects future-dated verification", async () => {
    const f = fixture();

    f.evidence.assertion.verifiedAt =
      new Date(Date.now() + 10000).toISOString();

    expect(await f.service.register("credential", f.input))
      .toMatchObject({ status: "DENIED" });

    expect(transaction).not.toHaveBeenCalled();
  });

  it("preserves captured founder configuration", async () => {
    const f = fixture();

    f.policy.phase = "PUBLIC_OPEN";
    f.policy.founderProviderSubject = "user_other";

    expect(await f.service.register("credential", f.input))
      .toMatchObject({ status: "REGISTERED" });

    expect(transaction.mock.calls[0][2]).toMatchObject({
      phase: "FOUNDER_ONLY",
      founderProviderSubject: "user_founder_test",
    });
  });

  it("captures input before asynchronous verification", async () => {
    const f = fixture();

    f.authority.verify.mockImplementation(async () => {
      f.input.callsign = "changed";
      return { status: "VERIFIED", evidence: f.evidence };
    });

    await f.service.register("credential", f.input);

    expect(transaction.mock.calls[0][3].callsign)
      .toBe("founder-test");
  });

  it("fails closed when verification throws", async () => {
    const f = fixture();

    f.authority.verify.mockRejectedValue(new Error("private"));

    expect(await f.service.register("credential", f.input))
      .toEqual({
        status: "UNAVAILABLE",
        reason: "REGISTRATION_AUTHORITY_UNAVAILABLE",
      });

    expect(transaction).not.toHaveBeenCalled();
  });

  it("fails closed when persistence throws", async () => {
    const f = fixture();

    transaction.mockRejectedValue(new Error("private"));

    expect(await f.service.register("credential", f.input))
      .toEqual({
        status: "UNAVAILABLE",
        reason: "REGISTRATION_AUTHORITY_UNAVAILABLE",
      });
  });

  it("fails closed without trusted dependencies", async () => {
    const service = createFounderRegistrationService();

    expect(await service.register("credential", {}))
      .toMatchObject({ status: "UNAVAILABLE" });

    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([null, "", " credential", {}, 123])(
    "rejects malformed credentials",
    async credential => {
      const f = fixture();

      expect(await f.service.register(credential, f.input))
        .toMatchObject({ status: "DENIED" });

      expect(f.authority.verify).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects accessor-based request input", async () => {
    const f = fixture();
    const getter = vi.fn(() => "founder-test");

    const input = {
      get callsign() { return getter(); },
      birthDate: "1980-01-01",
    };

    expect(await f.service.register("credential", input))
      .toMatchObject({ status: "DENIED" });

    expect(getter).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});