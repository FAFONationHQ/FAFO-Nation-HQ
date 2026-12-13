import type {
  createCommunityMemberDashboard,
} from "./community-member-dashboard";

type Reader = ReturnType<typeof createCommunityMemberDashboard>;

type Admission = Readonly<{
  admit(): Promise<"ALLOW" | "LIMIT" | "UNAVAILABLE">;
}>;

function respond(
  status: number,
  body: unknown,
): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "Vary": "Authorization, Origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function unavailable(): Response {
  return respond(503, { status: "UNAVAILABLE" });
}

/**
 * Internal private-dashboard request boundary.
 *
 * Requires a trusted reader, a separate dashboard
 * admission policy and a configured HTTPS origin.
 *
 * The founder-registration counter must not be reused
 * as the ordinary dashboard request allowance.
 *
 * No browser-supplied member ID or tenant is accepted.
 * No public route is activated by this module.
 */
export function createMemberDashboardRequestHandler(
  reader?: Reader,
  admission?: Admission,
  allowedOrigin?: string,
): (request: Request) => Promise<Response> {
  try {
    if (
      !reader ||
      typeof reader.read !== "function" ||
      !admission ||
      typeof admission.admit !== "function" ||
      !allowedOrigin
    ) return async () => unavailable();

    const origin = new URL(allowedOrigin);

    if (
      origin.protocol !== "https:" ||
      origin.origin !== allowedOrigin ||
      origin.username ||
      origin.password
    ) return async () => unavailable();

    return async (request: Request): Promise<Response> => {
      try {
        if (request.method !== "POST") {
          return respond(405, { status: "DENIED" });
        }

        if (request.headers.get("origin") !== allowedOrigin) {
          return respond(403, { status: "DENIED" });
        }

        const site = request.headers.get("sec-fetch-site");

        if (site !== null && site !== "same-origin") {
          return respond(403, { status: "DENIED" });
        }

        if (
          new URL(request.url).search ||
          request.body !== null ||
          request.signal.aborted
        ) {
          return respond(400, { status: "DENIED" });
        }

        const decision = await admission.admit();
        console.warn("NRDC_DASH_TRACE ADMISSION", decision);

        if (decision === "LIMIT") {
          return respond(429, { status: "LIMITED" });
        }

        if (decision !== "ALLOW") return unavailable();

        const authorization =
          request.headers.get("authorization");

        if (
          !authorization ||
          authorization.length > 16391 ||
          !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
            .test(authorization)
        ) {
          return respond(401, { status: "DENIED" });
        }

        const result = await reader.read(
          authorization.slice(7),
        );
        console.warn("NRDC_DASH_TRACE DASHBOARD_RESULT",
          result.status);

        if (request.signal.aborted) {
          return respond(400, { status: "DENIED" });
        }

        if (result.status === "AVAILABLE") {
          const dashboard = result.dashboard;

          return respond(200, {
            status: "AVAILABLE",
            dashboard: {
              callsign: dashboard.callsign,
              membershipNumber: dashboard.membershipNumber,
              membershipRecognition:
                dashboard.membershipRecognition,
              membershipSince: dashboard.membershipSince,
            },
          });
        }

        if (
          result.status === "DENIED" ||
          result.status === "NOT_REGISTERED"
        ) {
          return respond(403, { status: "DENIED" });
        }

        return unavailable();
      } catch {
        return unavailable();
      }
    };
  } catch {
    return async () => unavailable();
  }
}