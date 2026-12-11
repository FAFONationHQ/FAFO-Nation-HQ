import { describe, expect, it, vi } from "vitest";

import {
  createCommunityMemberDashboardAdmission,
} from "../../lib/foundation/community-member-dashboard-admission.ts";

function fixture(result) {
  const db = {
    $queryRaw: vi.fn(async () => result),
  };

  return {
    db,
    authority: createCommunityMemberDashboardAdmission(db),
  };
}

describe("independent member dashboard admission", () => {
  it.each(["ALLOW", "LIMIT"])(
    "preserves authoritative database decision %s",
    async decision => {
      const f = fixture([{ decision }]);

      expect(await f.authority.admit()).toBe(decision);
      expect(f.db.$queryRaw).toHaveBeenCalledOnce();

      const [statement, ...parameters] =
        f.db.$queryRaw.mock.calls[0];

      expect(statement.join(""))
        .toContain(
          "public.consume_member_dashboard_admission()",
        );

      expect(parameters).toEqual([]);
    },
  );

  it.each([
    undefined,
    null,
    [],
    {},
    [{ decision: "ALLOW" }, { decision: "ALLOW" }],
    [{}],
    [{ decision: "UNAVAILABLE" }],
    [{ decision: "UNKNOWN" }],
    [{ decision: true }],
    [{ decision: "allow" }],
    [{ decision: "ALLOW " }],
  ])("fails closed for invalid database output %#", async result => {
    const f = fixture(result);

    expect(await f.authority.admit()).toBe("UNAVAILABLE");
  });

  it("does not fall back when database admission fails", async () => {
    const f = fixture([]);

    f.db.$queryRaw.mockRejectedValue(
      new Error("private database failure"),
    );

    expect(await f.authority.admit()).toBe("UNAVAILABLE");
    expect(f.db.$queryRaw).toHaveBeenCalledOnce();
  });

  it("fails closed without persistence", async () => {
    const authority = createCommunityMemberDashboardAdmission();

    expect(await authority.admit()).toBe("UNAVAILABLE");
  });

  it("consults shared persistence for every attempt", async () => {
    const f = fixture([{ decision: "ALLOW" }]);

    f.db.$queryRaw
      .mockResolvedValueOnce([{ decision: "ALLOW" }])
      .mockResolvedValueOnce([{ decision: "LIMIT" }])
      .mockResolvedValueOnce([{ decision: "UNAVAILABLE" }]);

    expect(await f.authority.admit()).toBe("ALLOW");
    expect(await f.authority.admit()).toBe("LIMIT");
    expect(await f.authority.admit()).toBe("UNAVAILABLE");

    expect(f.db.$queryRaw).toHaveBeenCalledTimes(3);
  });

  it("shares database decisions across authority instances", async () => {
    const f = fixture([]);

    f.db.$queryRaw
      .mockResolvedValueOnce([{ decision: "ALLOW" }])
      .mockResolvedValueOnce([{ decision: "LIMIT" }]);

    const other = createCommunityMemberDashboardAdmission(f.db);

    expect(await f.authority.admit()).toBe("ALLOW");
    expect(await other.admit()).toBe("LIMIT");

    expect(f.db.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("ignores caller-supplied counter policy or identity", async () => {
    const f = fixture([{ decision: "LIMIT" }]);

    expect(await f.authority.admit({
      limit: 999999,
      scope: "attacker-controlled",
      timestamp: 0,
    })).toBe("LIMIT");

    const [, ...parameters] =
      f.db.$queryRaw.mock.calls[0];

    expect(parameters).toEqual([]);
  });

  it("exposes no mutable local admission counter", () => {
    const f = fixture([]);

    expect(Object.isFrozen(f.authority)).toBe(true);
    expect(Object.keys(f.authority)).toEqual(["admit"]);
  });
});

it("keeps registration and dashboard admission independent", async () => {
  const registration = await import(
    "../../lib/foundation/founder-registration-admission.ts"
  );

  const db = {
    $queryRaw: vi.fn(async statement => [{
      decision: statement.join("").includes(
        "consume_founder_registration_admission()",
      ) ? "LIMIT" : "ALLOW",
    }]),
  };

  expect(
    await registration.createFounderRegistrationAdmission(db).admit(),
  ).toBe("LIMIT");

  expect(
    await createCommunityMemberDashboardAdmission(db).admit(),
  ).toBe("ALLOW");
});