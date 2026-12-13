import type { createFounderWebAuthnService } from "./founder-webauthn-service";

type Service = ReturnType<typeof createFounderWebAuthnService>;
type Admission = {
  admit(): Promise<"ALLOW" | "LIMIT" | "UNAVAILABLE">;
};

function reply(status: string, http: number, options?: unknown) {
  return Response.json(
    options === undefined ? { status } : { status, options },
    {
      status: http,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export function createFounderWebAuthnRequestHandler(
  service?: Service,
  admission?: Admission,
) {
  return async (request: Request): Promise<Response> => {
    try {
      if (!service || !admission) return reply("UNAVAILABLE", 503);

      if (request.method !== "POST" ||
          request.headers.get("origin") !== "https://www.fafonationhq.com") {
        return reply("DENIED", 403);
      }

      const authorization = request.headers.get("authorization");
      if (!authorization ||
          !/^Bearer [A-Za-z0-9_.-]{1,16384}$/.test(authorization)) {
        return reply("DENIED", 403);
      }

      if (request.headers.get("content-type") !== "application/json") {
        return reply("DENIED", 415);
      }

      const allowed = await admission.admit();
      if (allowed !== "ALLOW") {
        return allowed === "LIMIT"
          ? reply("LIMITED", 429)
          : reply("UNAVAILABLE", 503);
      }

      const reader = request.body?.getReader();
      if (!reader) return reply("DENIED", 400);

      const chunks: Uint8Array[] = [];
      let size = 0;

      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 65536) {
          await reader.cancel();
          return reply("DENIED", 413);
        }
        chunks.push(next.value);
      }

      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch { return reply("DENIED", 400); }

      if (!body || typeof body !== "object" ||
          !["ENROLL", "AUTHENTICATE"].includes(body.purpose) ||
          !["BEGIN", "FINISH"].includes(body.action)) {
        return reply("DENIED", 400);
      }

      const token = authorization.slice(7);

      if (body.action === "BEGIN") {
        const result = await service.begin(token, body.purpose, body.code);
        if (result.status === "CHALLENGE_READY") {
          return reply(result.status, 200, result.options);
        }
        return result.status === "DENIED"
          ? reply("DENIED", 403)
          : reply("UNAVAILABLE", 503);
      }

      const result = await service.finish(
        token, body.purpose, body.response, body.code,
      );

      // Never expose internal authority evidence or credentials.
      if (result.status === "ENROLLED") return reply("ENROLLED", 200);
      if (result.status === "SECOND_FACTOR_VERIFIED") {
        return reply("DEVICE_VERIFIED", 200);
      }

      return result.status === "DENIED"
        ? reply("DENIED", 403)
        : reply("UNAVAILABLE", 503);
    } catch {
      return reply("UNAVAILABLE", 503);
    }
  };
}
