import { describe, expect, it, vi } from "vitest";

import {
  createCommunityMemberDashboard,
} from "../../lib/foundation/community-member-dashboard.ts";

function fixture(number = 1n) {
  const assignedAt = new Date("2026-12-01T12:00:00.000Z");

  const evidence = {
    assertion: {
      actorKind: "HUMAN",
      purpose: "CUSTOMER_AUTHENTICATION",
      provider: "clerk",
      providerSubject: "user_dashboard_test",
      verifiedEmail: true,
      verifiedAt: new Date(Date.now() - 1000).toISOString(),
      verificationReference: "synthetic-only",
    },
    verifiedEmail: "member@example.invalid",
    freshUntil: new Date(Date.now() + 60000).toISOString(),
  };

  const authority = {
    verify: vi.fn(async () => ({
      status: "VERIFIED",
      evidence,
    })),
  };

  const row = {
    callsign: "TestFounder",
    memberNumber: number,
    assignedAt,
  };

  const db = {
    $queryRaw: vi.fn(async () => [row]),
  };

  return {
    db,
    authority,
    evidence,
    row,
    reader: createCommunityMemberDashboard(
      db,
      authority,
      "fafo",
    ),
  };
}

describe("private canonical member dashboard", () => {
  it("returns the founder's permanent membership display", async () => {
    const f = fixture();

    expect(await f.reader.read("credential"))
      .toEqual({
        status: "AVAILABLE",
        dashboard: {
          callsign: "TestFounder",
          membershipNumber: "000001",
          membershipRecognition: "FOUNDING_MEMBER",
          membershipSince: f.row.assignedAt.toISOString(),
        },
      });

    expect(f.authority.verify)
      .toHaveBeenCalledExactlyOnceWith("credential");
  });

  it.each([
    [2n, "000002"],
    [17n, "000017"],
    [999999n, "999999"],
    [1000000n, "1000000"],
  ])("preserves ordinary membership number %#", async (number, display) => {
    const f = fixture(number);

    expect(await f.reader.read("credential"))
      .toMatchObject({
        status: "AVAILABLE",
        dashboard: {
          membershipNumber: display,
          membershipRecognition: "MEMBER",
        },
      });
  });

  it("queries the authenticated subject and fixed tenant", async () => {
    const f = fixture();

    await f.reader.read("credential");

    const [statement, ...parameters] =
      f.db.$queryRaw.mock.calls[0];

    expect(parameters).toEqual([
      "clerk",
      "user_dashboard_test",
      "fafo",
    ]);

    const sql = statement.join("?");

    expect(sql).toContain(
      'public."AuthenticationIdentity"',
    );

    expect(sql).toContain(
      'public."CommunityMembershipNumber"',
    );

    expect(sql).toContain(
      'n."memberId" = m."memberId"',
    );

    expect(sql).toContain(
      'n."tenantId" = m."tenantId"',
    );

    for (const alias of ["a", "u", "m", "t"]) {
      expect(sql).toContain(
        `${alias}."status"::text = 'ACTIVE'`,
      );
    }

    expect(sql).toContain('a."revokedAt" IS NULL');

    for (const alias of ["u", "m", "t"]) {
      expect(sql).toContain(
        `${alias}."suspensionEffectiveAt" IS NULL`,
      );

      expect(sql).toContain(
        `${alias}."suspensionReason" IS NULL`,
      );
    }
  });

  it("never accepts another member or tenant from callers", async () => {
    const f = fixture();

    await f.reader.read("credential", {
      memberId: "another-member",
      tenantId: "another-tenant",
    });

    expect(f.db.$queryRaw.mock.calls[0].slice(1))
      .toEqual(["clerk", "user_dashboard_test", "fafo"]);
  });

  it("projects no email, internal identity or privileges", async () => {
    const f = fixture();

    Object.assign(f.row, {
      email: "private@example.invalid",
      providerSubject: "private-provider-subject",
      memberId: "private-id",
      role: "ADMIN",
      permissionGrants: ["ADMIN"],
    });

    const result = await f.reader.read("credential");

    expect(Object.keys(result.dashboard).sort())
      .toEqual([
        "callsign",
        "membershipNumber",
        "membershipRecognition",
        "membershipSince",
      ].sort());

    expect(Object.isFrozen(result.dashboard)).toBe(true);
  });

  it.each(["DENIED", "UNAVAILABLE"])(
    "preserves authentication failure %s",
    async status => {
      const f = fixture();

      f.authority.verify.mockResolvedValue({ status });

      expect(await f.reader.read("credential"))
        .toEqual({ status });

      expect(f.db.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["provider", "other-provider"],
    ["purpose", "PRIVILEGED_EXECUTION"],
    ["actorKind", "SERVICE"],
    ["verifiedEmail", false],
  ])("rejects inappropriate identity evidence %s", async (field, value) => {
    const f = fixture();

    f.evidence.assertion[field] = value;

    expect(await f.reader.read("credential"))
      .toEqual({ status: "DENIED" });

    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects expired evidence", async () => {
    const f = fixture();

    f.evidence.freshUntil =
      new Date(Date.now() - 1000).toISOString();

    expect(await f.reader.read("credential"))
      .toEqual({ status: "DENIED" });

    expect(f.db.$queryRaw).not.toHaveBeenCalled();
  });

  it("rejects evidence that expires during persistence access", async () => {
    const f = fixture();

    f.db.$queryRaw.mockImplementation(async () => {
      f.evidence.freshUntil =
        new Date(Date.now() - 1000).toISOString();

      return [f.row];
    });

    expect(await f.reader.read("credential"))
      .toEqual({ status: "DENIED" });
  });

  it("does not invent membership for an authenticated visitor", async () => {
    const f = fixture();

    f.db.$queryRaw.mockResolvedValue([]);

    expect(await f.reader.read("credential"))
      .toEqual({ status: "NOT_REGISTERED" });
  });

  it("fails closed for ambiguous membership records", async () => {
    const f = fixture();

    f.db.$queryRaw.mockResolvedValue([f.row, f.row]);

    expect(await f.reader.read("credential"))
      .toEqual({ status: "UNAVAILABLE" });
  });

  it.each([
    ["callsign", null],
    ["callsign", ""],
    ["memberNumber", 0n],
    ["memberNumber", -1n],
    ["memberNumber", "1"],
    ["assignedAt", "2026-12-01"],
    ["assignedAt", new Date("invalid")],
  ])("rejects malformed persistent record %#", async (field, value) => {
    const f = fixture();

    f.row[field] = value;

    expect(await f.reader.read("credential"))
      .toEqual({ status: "UNAVAILABLE" });
  });

  it("does not cache dashboard authority across requests", async () => {
    const f = fixture();

    expect(await f.reader.read("credential"))
      .toMatchObject({ status: "AVAILABLE" });

    f.authority.verify.mockResolvedValue({
      status: "DENIED",
    });

    expect(await f.reader.read("credential"))
      .toEqual({ status: "DENIED" });

    expect(f.authority.verify).toHaveBeenCalledTimes(2);
    expect(f.db.$queryRaw).toHaveBeenCalledOnce();
  });

  it("contains database failures without disclosing details", async () => {
    const f = fixture();

    f.db.$queryRaw.mockRejectedValue(
      new Error("private database details"),
    );

    expect(await f.reader.read("credential"))
      .toEqual({ status: "UNAVAILABLE" });
  });

  it("contains provider failures", async () => {
    const f = fixture();

    f.authority.verify.mockRejectedValue(
      new Error("private provider details"),
    );

    expect(await f.reader.read("credential"))
      .toEqual({ status: "UNAVAILABLE" });
  });

  it("fails closed without trusted configuration", async () => {
    const reader = createCommunityMemberDashboard();

    expect(await reader.read("credential"))
      .toEqual({ status: "UNAVAILABLE" });
  });

  it.each([null, "", {}, 123, " credential"])(
    "rejects invalid credential %#",
    async credential => {
      const f = fixture();

      expect(await f.reader.read(credential))
        .toEqual({ status: "DENIED" });

      expect(f.authority.verify).not.toHaveBeenCalled();
      expect(f.db.$queryRaw).not.toHaveBeenCalled();
    },
  );
});