import { describe, expect, it, vi } from "vitest";

import {
  createCommunityAccountRoutes,
  communityAccountRoutes,
} from "../../lib/foundation/community-account-routes.ts";

import {
  POST as registrationPOST,
  runtime as registrationRuntime,
  dynamic as registrationDynamic,
} from "../../app/api/community/founder-registration/route.ts";

import {
  POST as dashboardPOST,
  runtime as dashboardRuntime,
  dynamic as dashboardDynamic,
} from "../../app/api/community/dashboard/route.ts";

import {
  COMMUNITY_ACCOUNT_ENDPOINTS,
} from "../../lib/community/member-account-client.ts";

const origin = "https://example.invalid";

function config() {
  return {
    environment: "production",
    registrationPhase: "FOUNDER_ONLY",
    issuer: "https://clerk.example.invalid",
    applicationOrigin: origin,
    publishableKey: "pk_live_" +
      Buffer.from("clerk.example.invalid$").toString("base64"),
    secretKey: "sk_live_SYNTHETIC_TEST_ONLY",
    tenantId: "fafo",
    founderProviderSubject: "user_test_founder",
  };
}

function request(operation, suppliedOrigin = origin) {
  return new Request(
    origin + COMMUNITY_ACCOUNT_ENDPOINTS[operation],
    {
      method: "POST",
      headers: {
        origin: suppliedOrigin,
        authorization: "Bearer header.payload.signature",
        ...(operation === "registration"
          ? { "content-type": "application/json" }
          : {}),
      },
      ...(operation === "registration"
        ? {
            body: JSON.stringify({
              callsign: "SyntheticFounder",
              birthDate: "1980-01-01",
            }),
          }
        : {}),
    },
  );
}

describe("community account route assembly", () => {
  it.each([
    ["registration", registrationPOST],
    ["dashboard", dashboardPOST],
  ])("keeps the actual Next.js endpoint closed: %s", async (operation, handler) => {
    const response = await handler(request(operation));

    expect(response.status).toBe(503);
    expect(await response.json())
      .toEqual({ status: "UNAVAILABLE" });

    expect(response.headers.get("cache-control"))
      .toContain("no-store");
  });

  it("uses dynamic server execution for both routes", () => {
    expect(registrationRuntime).toBe("nodejs");
    expect(dashboardRuntime).toBe("nodejs");
    expect(registrationDynamic).toBe("force-dynamic");
    expect(dashboardDynamic).toBe("force-dynamic");
    expect(Object.isFrozen(communityAccountRoutes)).toBe(true);
  });

  it("requires explicit trusted server dependencies", async () => {
    const db = { $queryRaw: vi.fn() };
    const routes = createCommunityAccountRoutes(db);

    expect((await routes.registration(
      request("registration"),
    )).status).toBe(503);

    expect((await routes.dashboard(
      request("dashboard"),
    )).status).toBe(503);

    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("uses the independent registration admission function", async () => {
    const db = {
      $queryRaw: vi.fn(async () => [{ decision: "LIMIT" }]),
    };

    const routes = createCommunityAccountRoutes(db, config());

    expect((await routes.registration(
      request("registration"),
    )).status).toBe(429);

    expect(db.$queryRaw).toHaveBeenCalledOnce();

    expect(db.$queryRaw.mock.calls[0][0].join(""))
      .toContain("consume_founder_registration_admission()");
  });

  it("uses the independent dashboard admission function", async () => {
    const db = {
      $queryRaw: vi.fn(async () => [{ decision: "LIMIT" }]),
    };

    const routes = createCommunityAccountRoutes(db, config());

    expect((await routes.dashboard(
      request("dashboard"),
    )).status).toBe(429);

    expect(db.$queryRaw).toHaveBeenCalledOnce();

    expect(db.$queryRaw.mock.calls[0][0].join(""))
      .toContain("consume_member_dashboard_admission()");
  });

  it("denies cross-origin access before database admission", async () => {
    const db = { $queryRaw: vi.fn() };
    const routes = createCommunityAccountRoutes(db, config());

    for (const operation of ["registration", "dashboard"]) {
      const response = await routes[operation](
        request(operation, "https://other.example.invalid"),
      );

      expect(response.status).toBe(403);
    }

    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(["CLOSED", "PUBLIC_OPEN"])(
    "rejects unauthorized commissioning phase %s",
    async registrationPhase => {
      const db = { $queryRaw: vi.fn() };

      const routes = createCommunityAccountRoutes(db, {
        ...config(),
        registrationPhase,
      });

      for (const operation of ["registration", "dashboard"]) {
        expect((await routes[operation](
          request(operation),
        )).status).toBe(503);
      }

      expect(db.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it("contains admission persistence failures", async () => {
    const db = {
      $queryRaw: vi.fn(async () => {
        throw new Error("private database details");
      }),
    };

    const routes = createCommunityAccountRoutes(db, config());

    for (const operation of ["registration", "dashboard"]) {
      const response = await routes[operation](request(operation));

      expect(response.status).toBe(503);

      expect(await response.json())
        .toEqual({ status: "UNAVAILABLE" });
    }
  });
});