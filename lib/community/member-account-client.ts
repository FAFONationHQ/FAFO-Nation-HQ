import type {
  PrivateMemberDashboard,
} from "../foundation/community-member-dashboard";

export const COMMUNITY_ACCOUNT_ENDPOINTS = Object.freeze({
  registration: "/api/community/founder-registration",
  dashboard: "/api/community/dashboard",
});

type Failure = Readonly<{
  status: "DENIED" | "UNAVAILABLE" | "LIMITED" | "CONFLICT";
}>;

export type BrowserRegistrationResult =
  | Readonly<{
      status: "REGISTERED" | "ALREADY_REGISTERED";
      memberNumber: "000001";
    }>
  | Failure;

export type BrowserDashboardResult =
  | Readonly<{
      status: "AVAILABLE";
      dashboard: PrivateMemberDashboard;
    }>
  | Failure;

type TokenReader = () => Promise<string | null>;

function failure(status: Failure["status"]): Failure {
  return Object.freeze({ status });
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
}

function validateDashboard(
  value: unknown,
): PrivateMemberDashboard | null {
  const data = record(value);

  if (!data) return null;

  const callsign = data.callsign;
  const number = data.membershipNumber;
  const recognition = data.membershipRecognition;
  const since = data.membershipSince;

  if (
    typeof callsign !== "string" ||
    !callsign.trim() ||
    callsign.length > 128 ||
    typeof number !== "string" ||
    !/^[0-9]{6,19}$/.test(number) ||
    BigInt(number) <= BigInt(0) ||
    BigInt(number).toString().padStart(6, "0") !== number ||
    recognition !== (
      number === "000001" ? "FOUNDING_MEMBER" : "MEMBER"
    ) ||
    typeof since !== "string" ||
    !Number.isFinite(Date.parse(since)) ||
    new Date(since).toISOString() !== since ||
    Date.parse(since) > Date.now()
  ) return null;

  return Object.freeze({
    callsign,
    membershipNumber: number,
    membershipRecognition: number === "000001" ? "FOUNDING_MEMBER" : "MEMBER",
    membershipSince: since,
  });
}

/**
 * Browser transport only.
 * Authentication remains with the configured identity provider.
 * Server-side authority remains mandatory for every operation.
 *
 * No local credential persistence, caller-selected tenant,
 * alternate endpoint, automatic retry or account creation fallback.
 */
export function createMemberAccountClient(
  getToken: TokenReader,
  transport: typeof fetch = fetch,
) {
  async function send(
    operation: keyof typeof COMMUNITY_ACCOUNT_ENDPOINTS,
    payload?: Readonly<{ callsign: string; birthDate: string }>,
  ): Promise<{ status: "RESPONSE"; body: unknown; code: number } | Failure> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const token = await getToken();

      if (
        typeof token !== "string" ||
        token.length > 16384 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
          .test(token)
      ) return failure("DENIED");

      if (controller.signal.aborted) {
        return failure("UNAVAILABLE");
      }

      const response = await transport(
        COMMUNITY_ACCOUNT_ENDPOINTS[operation],
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            ...(payload
              ? { "Content-Type": "application/json" }
              : {}),
          },
          ...(payload
            ? { body: JSON.stringify(payload) }
            : {}),
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: controller.signal,
        },
      );

      if (response.status === 429) return failure("LIMITED");

      if (
        response.status === 401 ||
        response.status === 403
      ) return failure("DENIED");

      if (response.status === 409) return failure("CONFLICT");

      if (
        !response.ok ||
        controller.signal.aborted
      ) return failure("UNAVAILABLE");

      const body: unknown = await response.json();

      if (controller.signal.aborted) {
        return failure("UNAVAILABLE");
      }

      return {
        status: "RESPONSE",
        body,
        code: response.status,
      };
    } catch {
      return failure("UNAVAILABLE");
    } finally {
      clearTimeout(timeout);
    }
  }

  return Object.freeze({
    async registerFounder(
      callsign: string,
      birthDate: string,
    ): Promise<BrowserRegistrationResult> {
      if (
        typeof callsign !== "string" ||
        !callsign.trim() ||
        callsign.length > 128 ||
        typeof birthDate !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)
      ) return failure("DENIED");

      const result = await send(
        "registration",
        { callsign, birthDate },
      );

      if (result.status !== "RESPONSE") return result;

      const data = record(result.body);

      if (
        !data ||
        data.memberNumber !== "000001"
      ) return failure("UNAVAILABLE");

      if (
        (result.code === 201 && data.status === "REGISTERED") ||
        (result.code === 200 && data.status === "ALREADY_REGISTERED")
      ) {
        return Object.freeze({
          status: data.status,
          memberNumber: "000001",
        });
      }

      return failure("UNAVAILABLE");
    },

    async readDashboard(): Promise<BrowserDashboardResult> {
      const result = await send("dashboard");

      if (result.status !== "RESPONSE") return result;

      const data = record(result.body);

      if (
        result.code !== 200 ||
        !data ||
        data.status !== "AVAILABLE"
      ) return failure("UNAVAILABLE");

      const dashboard = validateDashboard(data.dashboard);

      if (!dashboard) return failure("UNAVAILABLE");

      return Object.freeze({
        status: "AVAILABLE",
        dashboard,
      });
    },
  });
}