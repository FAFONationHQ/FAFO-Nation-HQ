import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  createMemberDashboardRequestHandler,
} from "../../lib/foundation/community-member-dashboard-request.ts";

import {
  MemberDashboard,
} from "../../components/community/MemberDashboard.tsx";

const origin = "https://example.invalid";

const dashboard = {
  callsign: "SyntheticFounder",
  membershipNumber: "000001",
  membershipRecognition: "FOUNDING_MEMBER",
  membershipSince: "2026-12-01T12:00:00.000Z",
};

function fixture() {
  const reader = {
    read: vi.fn(async () => ({
      status: "AVAILABLE",
      dashboard,
    })),
  };

  const admission = {
    admit: vi.fn(async () => "ALLOW"),
  };

  return {
    reader,
    admission,
    handler: createMemberDashboardRequestHandler(
      reader, admission, origin,
    ),
  };
}

function request(options = {}) {
  return new Request(
    origin + "/dashboard" + (options.query ?? ""),
    {
      method: options.method ?? "POST",
      headers: {
        origin,
        authorization: "Bearer header.payload.signature",
        ...options.headers,
      },
      ...(options.body === undefined
        ? {}
        : { body: options.body }),
    },
  );
}

describe("private dashboard request integration", () => {
  it("returns the authorized minimized dashboard", async () => {
    const f = fixture();
    const response = await f.handler(request());

    expect(response.status).toBe(200);

    expect(await response.json()).toEqual({
      status: "AVAILABLE",
      dashboard,
    });

    expect(f.reader.read)
      .toHaveBeenCalledExactlyOnceWith(
        "header.payload.signature",
      );

    expect(response.headers.get("cache-control"))
      .toBe("private, no-store, max-age=0");
  });

  it("does not transmit extra persistent fields", async () => {
    const f = fixture();

    f.reader.read.mockResolvedValue({
      status: "AVAILABLE",
      dashboard: {
        ...dashboard,
        email: "private@example.invalid",
        memberId: "private-id",
        role: "ADMIN",
      },
    });

    expect(await (await f.handler(request())).json())
      .toEqual({ status: "AVAILABLE", dashboard });
  });

  it.each([
    "https://other.example.invalid",
    "null",
    "",
  ])("rejects incompatible origin %s", async value => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { origin: value },
    }))).status).toBe(403);

    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it("rejects cross-site browser requests", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: { "sec-fetch-site": "cross-site" },
    }))).status).toBe(403);

    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it("rejects caller-selected member identifiers", async () => {
    const f = fixture();

    expect((await f.handler(request({
      query: "?memberId=another-user",
    }))).status).toBe(400);

    expect((await f.handler(request({
      body: JSON.stringify({ tenantId: "other" }),
    }))).status).toBe(400);

    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it("rejects unauthorized methods", async () => {
    const f = fixture();

    expect((await f.handler(request({
      method: "GET",
    }))).status).toBe(405);
  });

  it.each(["", "Basic test", "Bearer malformed"])(
    "rejects invalid credentials %#",
    async authorization => {
      const f = fixture();

      expect((await f.handler(request({
        headers: { authorization },
      }))).status).toBe(401);

      expect(f.reader.read).not.toHaveBeenCalled();
    },
  );

  it("does not accept a cookie as bearer authority", async () => {
    const f = fixture();

    expect((await f.handler(request({
      headers: {
        authorization: "",
        cookie: "__session=synthetic",
      },
    }))).status).toBe(401);
  });

  it.each([
    ["LIMIT", 429],
    ["UNAVAILABLE", 503],
    ["UNKNOWN", 503],
  ])("enforces admission result %s", async (status, code) => {
    const f = fixture();
    f.admission.admit.mockResolvedValue(status);

    expect((await f.handler(request())).status).toBe(code);
    expect(f.reader.read).not.toHaveBeenCalled();
  });

  it.each(["DENIED", "NOT_REGISTERED"])(
    "does not expose membership data for %s",
    async status => {
      const f = fixture();

      f.reader.read.mockResolvedValue({ status });

      const response = await f.handler(request());

      expect(response.status).toBe(403);
      expect(await response.json())
        .toEqual({ status: "DENIED" });
    },
  );

  it("contains reader errors", async () => {
    const f = fixture();

    f.reader.read.mockRejectedValue(
      new Error("private details"),
    );

    const response = await f.handler(request());

    expect(response.status).toBe(503);
    expect(await response.json())
      .toEqual({ status: "UNAVAILABLE" });
  });

  it("requires a separate admission dependency", async () => {
    const f = fixture();

    const handler = createMemberDashboardRequestHandler(
      f.reader, undefined, origin,
    );

    expect((await handler(request())).status).toBe(503);
    expect(f.reader.read).not.toHaveBeenCalled();
  });
});

describe("FAFO private dashboard presentation", () => {
  function render(result) {
    return renderToStaticMarkup(
      createElement(MemberDashboard, { result }),
    );
  }

  it("renders actual founder information from the projection", () => {
    const html = render({
      status: "AVAILABLE",
      dashboard,
    });

    expect(html).toContain("SyntheticFounder");
    expect(html).toContain("#000001");
    expect(html).toContain("Founding Member");
    expect(html).toContain("2026-12-01");
    expect(html).toContain("Private Member Information");
  });

  it("renders ordinary membership without founder recognition", () => {
    const html = render({
      status: "AVAILABLE",
      dashboard: {
        ...dashboard,
        membershipNumber: "000002",
        membershipRecognition: "MEMBER",
      },
    });

    expect(html).toContain("#000002");
    expect(html).not.toContain("#000001");
    expect(html).not.toContain("Founding Member");
  });

  it.each([
    "DENIED",
    "UNAVAILABLE",
    "NOT_REGISTERED",
  ])("shows no membership data for %s", status => {
    const html = render({ status });

    expect(html).toContain("Member Dashboard");
    expect(html).not.toContain("#000001");
    expect(html).not.toContain("SyntheticFounder");
    expect(html).not.toContain("Founding Member");
  });

  it("escapes callsign markup", () => {
    const html = render({
      status: "AVAILABLE",
      dashboard: {
        ...dashboard,
        callsign: "<script>alert(1)</script>",
      },
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("does not claim public visibility or administrator access", () => {
    const html = render({
      status: "AVAILABLE",
      dashboard,
    });

    expect(html).not.toContain("Administrator");
    expect(html).not.toContain("Admin Panel");
    expect(html).toContain("does not automatically publish");
  });
});