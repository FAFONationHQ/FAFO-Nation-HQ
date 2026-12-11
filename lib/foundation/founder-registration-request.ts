import type {
  createFounderRegistrationService,
} from "./founder-registration-service";

type FounderService = ReturnType<
  typeof createFounderRegistrationService
>;

type AdmissionDecision =
  | "ALLOW"
  | "LIMIT"
  | "UNAVAILABLE";

type TrustedAdmission = Readonly<{
  admit(): Promise<AdmissionDecision>;
}>;

const MAX_BODY_BYTES = 4096;

function respond(
  status: number,
  body: Record<string, string>,
): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function unavailable(): Response {
  return respond(503, { status: "UNAVAILABLE" });
}

function validOrigin(value: string): boolean {
  try {
    const url = new URL(value);

    return url.protocol === "https:"
      && url.origin === value
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

async function readBody(request: Request): Promise<
  | { status: "OK"; value: unknown }
  | { status: "INVALID" | "TOO_LARGE" }
> {
  const length = request.headers.get("content-length");

  if (length !== null) {
    if (!/^\d+$/.test(length)) {
      return { status: "INVALID" };
    }

    if (Number(length) > MAX_BODY_BYTES) {
      return { status: "TOO_LARGE" };
    }
  }

  if (!request.body) return { status: "INVALID" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) break;

      total += result.value.byteLength;

      if (total > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return { status: "TOO_LARGE" };
      }

      chunks.push(result.value);
    }

    if (
      length !== null &&
      Number(length) !== total
    ) {
      return { status: "INVALID" };
    }

    const bytes = new Uint8Array(total);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(bytes);

    return {
      status: "OK",
      value: JSON.parse(text),
    };
  } catch {
    return { status: "INVALID" };
  } finally {
    reader.releaseLock();
  }
}

/**
 * Internal request boundary for founder-only registration.
 *
 * Dependencies and origin are established by trusted
 * server composition, never by request headers or body.
 *
 * Admission must use a governed server-side rate limiter.
 * This module does not implement or certify that limiter.
 *
 * No production route or live registration activation.
 */
export function createFounderRegistrationRequestHandler(
  service?: FounderService,
  admission?: TrustedAdmission,
  allowedOrigin?: string,
): (request: Request) => Promise<Response> {
  if (
    !service ||
    typeof service.register !== "function" ||
    !admission ||
    typeof admission.admit !== "function" ||
    !allowedOrigin ||
    !validOrigin(allowedOrigin)
  ) {
    return async () => unavailable();
  }

  const origin = allowedOrigin;

  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== "POST") {
        return respond(405, { status: "DENIED" });
      }

      if (request.headers.get("origin") !== origin) {
        return respond(403, { status: "DENIED" });
      }

      const site = request.headers.get("sec-fetch-site");

      if (site !== null && site !== "same-origin") {
        return respond(403, { status: "DENIED" });
      }

      const type = request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();

      if (type !== "application/json") {
        return respond(415, { status: "DENIED" });
      }

      const decision = await admission.admit();

      if (decision === "LIMIT") {
        return respond(429, { status: "LIMITED" });
      }

      if (decision !== "ALLOW") {
        return unavailable();
      }

      const authorization = request.headers
        .get("authorization");

      if (
        !authorization ||
        !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
          .test(authorization) ||
        authorization.length > 16391
      ) {
        return respond(401, { status: "DENIED" });
      }

      const body = await readBody(request);

      if (body.status === "TOO_LARGE") {
        return respond(413, { status: "DENIED" });
      }

      if (body.status !== "OK") {
        return respond(400, { status: "DENIED" });
      }

      if (request.signal.aborted) {
        return respond(400, { status: "DENIED" });
      }

      const result = await service.register(
        authorization.slice(7),
        body.value,
      );

      switch (result.status) {
        case "REGISTERED":
        case "ALREADY_REGISTERED":
          if (result.memberNumber !== "1") {
            return unavailable();
          }

          return respond(
            result.status === "REGISTERED" ? 201 : 200,
            {
              status: result.status,
              memberNumber: "000001",
            },
          );

        case "DENIED":
          return respond(403, { status: "DENIED" });

        case "CONFLICT":
          return respond(409, { status: "CONFLICT" });

        default:
          return unavailable();
      }
    } catch {
      return unavailable();
    }
  };
}