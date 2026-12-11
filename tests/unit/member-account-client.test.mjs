import { describe, expect, it, vi } from "vitest";

import {
  createMemberAccountClient,
  COMMUNITY_ACCOUNT_ENDPOINTS,
} from "../../lib/community/member-account-client.ts";

const dashboard = {
  callsign: "SyntheticFounder",
  membershipNumber: "000001",
  membershipRecognition: "FOUNDING_MEMBER",
  membershipSince: "2026-12-01T12:00:00.000Z",
};

function fixture(body = {
  status: "AVAILABLE",
  dashboard,
}, code = 200) {
  const getToken = vi.fn(async () => "header.payload.signature");
  const transport = vi.fn(async () =>
    Response.json(body, { status: code }),
  );

  return {
    getToken,
    transport,
    client: createMemberAccountClient(getToken, transport),
  };
}

describe("member account browser transport", () => {
  it("connects to the private dashboard endpoint", async () => {
    const f = fixture();

    expect(await f.client.readDashboard()).toEqual({
      status: "AVAILABLE",
      dashboard,
    });

    const [path, options] = f.transport.mock.calls[0];

    expect(path).toBe("/api/community/dashboard");
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    expect(options.cache).toBe("no-store");
    expect(options.credentials).toBe("omit");
    expect(options.redirect).toBe("error");
    expect(options.headers.Authorization)
      .toBe("Bearer header.payload.signature");
  });

  it("submits only the approved registration fields", async () => {
    const f = fixture({
      status: "REGISTERED",
      memberNumber: "000001",
    }, 201);

    expect(await f.client.registerFounder(
      "SyntheticFounder", "1980-01-01",
      { role: "ADMIN", tenantId: "other" },
    )).toEqual({
      status: "REGISTERED",
      memberNumber: "000001",
    });

    const [path, options] = f.transport.mock.calls[0];

    expect(path).toBe("/api/community/founder-registration");

    expect(JSON.parse(options.body)).toEqual({
      callsign: "SyntheticFounder",
      birthDate: "1980-01-01",
    });
  });

  it("recognizes idempotent founder registration", async () => {
    const f = fixture({
      status: "ALREADY_REGISTERED",
      memberNumber: "000001",
    });

    expect(await f.client.registerFounder(
      "SyntheticFounder", "1980-01-01",
    )).toEqual({
      status: "ALREADY_REGISTERED",
      memberNumber: "000001",
    });
  });

  it("rejects an unexpected founder number", async () => {
    const f = fixture({
      status: "REGISTERED",
      memberNumber: "000002",
    }, 201);

    expect(await f.client.registerFounder(
      "SyntheticFounder", "1980-01-01",
    )).toEqual({ status: "UNAVAILABLE" });
  });

  it.each([null, "", "invalid", "Bearer a.b.c"])(
    "rejects missing or malformed authentication %#",
    async token => {
      const f = fixture();
      f.getToken.mockResolvedValue(token);

      expect(await f.client.readDashboard())
        .toEqual({ status: "DENIED" });

      expect(f.transport).not.toHaveBeenCalled();
    },
  );

  it("requests a fresh credential for each operation", async () => {
    const f = fixture();

    await f.client.readDashboard();

    f.getToken.mockResolvedValue(null);

    expect(await f.client.readDashboard())
      .toEqual({ status: "DENIED" });

    expect(f.getToken).toHaveBeenCalledTimes(2);
    expect(f.transport).toHaveBeenCalledOnce();
  });

  it.each([
    [401, "DENIED"],
    [403, "DENIED"],
    [409, "CONFLICT"],
    [429, "LIMITED"],
    [500, "UNAVAILABLE"],
    [503, "UNAVAILABLE"],
  ])("contains HTTP failure %s", async (code, status) => {
    const f = fixture({ privateDetails: "never expose" }, code);

    expect(await f.client.readDashboard())
      .toEqual({ status });

    expect(f.transport).toHaveBeenCalledOnce();
  });

  it("contains transport failure without retry", async () => {
    const f = fixture();

    f.transport.mockRejectedValue(
      new Error("private network details"),
    );

    expect(await f.client.readDashboard())
      .toEqual({ status: "UNAVAILABLE" });

    expect(f.transport).toHaveBeenCalledOnce();
  });

  it("contains identity provider failure", async () => {
    const f = fixture();

    f.getToken.mockRejectedValue(new Error("private details"));

    expect(await f.client.readDashboard())
      .toEqual({ status: "UNAVAILABLE" });

    expect(f.transport).not.toHaveBeenCalled();
  });

  it("minimizes the dashboard projection", async () => {
    const f = fixture({
      status: "AVAILABLE",
      dashboard: {
        ...dashboard,
        email: "private@example.invalid",
        role: "ADMIN",
        memberId: "private-id",
      },
    });

    expect(await f.client.readDashboard()).toEqual({
      status: "AVAILABLE",
      dashboard,
    });
  });

  it.each([
    ["membershipNumber", "000000"],
    ["membershipNumber", "000002"],
    ["membershipNumber", "0000001"],
    ["membershipRecognition", "ADMIN"],
    ["callsign", ""],
    ["membershipSince", "invalid"],
  ])("rejects invalid dashboard data %#", async (field, value) => {
    const f = fixture({
      status: "AVAILABLE",
      dashboard: { ...dashboard, [field]: value },
    });

    expect(await f.client.readDashboard())
      .toEqual({ status: "UNAVAILABLE" });
  });

  it("rejects invalid registration input before network access", async () => {
    const f = fixture();

    expect(await f.client.registerFounder("", "invalid"))
      .toEqual({ status: "DENIED" });

    expect(f.getToken).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it("uses fixed immutable same-origin endpoint paths", () => {
    expect(Object.isFrozen(COMMUNITY_ACCOUNT_ENDPOINTS)).toBe(true);

    expect(COMMUNITY_ACCOUNT_ENDPOINTS).toEqual({
      registration: "/api/community/founder-registration",
      dashboard: "/api/community/dashboard",
    });
  });
});