import type {
  ClerkObservationTransport,
  ClerkTokenVerification,
} from "./clerk-session-observation";

export type ClerkSdkTransportConfiguration = Readonly<{
  issuer: string;
  authorizedParties: readonly string[];
  jwtKey: string;
}>;

type VerificationOptions = {
  jwtKey: string;
  issuer: string;
  authorizedParties: string[];
  clockSkewInMs: number;
};

export interface ClerkSdkVerifier {
  verifyToken(
    credential: string,
    options: VerificationOptions,
  ): Promise<unknown>;
}

export interface ClerkSdkSessionReader {
  getSession(sessionId: string): Promise<unknown>;
}

const SESSION_CATEGORY = "cl_B7d4PD111AAA";

const denied = Object.freeze({
  status: "DENIED" as const,
});

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

const credentialRejections = new Set([
  "token-invalid",
  "token-invalid-signature",
  "token-expired",
  "token-not-active-yet",
  "token-invalid-authorized-parties",
  "token-invalid-issuer",
]);

function record(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object"
    && value !== null
    && !Array.isArray(value);
}

/**
 * Header inspection is a rejection filter only.
 * It never establishes signature or session authenticity.
 */
function isSessionCredential(
  credential: string,
): boolean {
  try {
    if (
      typeof credential !== "string"
      || credential.length > 16384
    ) return false;

    const segments = credential.split(".");

    if (
      segments.length !== 3
      || !segments.every(
        segment => /^[A-Za-z0-9_-]+$/.test(segment),
      )
    ) return false;

    const header = JSON.parse(
      Buffer.from(
        segments[0],
        "base64url",
      ).toString("utf8"),
    );

    return record(header)
      && header.cat === SESSION_CATEGORY
      && header.alg === "RS256"
      && header.typ === "JWT";
  } catch {
    return false;
  }
}

/**
 * Trusted server composition only.
 *
 * The SDK, public verification key and session reader
 * must originate from the same configured Clerk instance.
 *
 * No credential decoding can substitute for SDK verification.
 * Every session lookup contacts the configured reader.
 * No cached or ordinary-authentication fallback.
 */
export function createClerkSdkTransport(
  sdk?: ClerkSdkVerifier,
  sessions?: ClerkSdkSessionReader,
  configuration?: ClerkSdkTransportConfiguration,
): ClerkObservationTransport {
  const config = configuration
    ? Object.freeze({
        issuer: configuration.issuer,
        jwtKey: configuration.jwtKey,
        authorizedParties: Object.freeze([
          ...configuration.authorizedParties,
        ]),
      })
    : undefined;

  const verify = sdk?.verifyToken.bind(sdk);
  const read = sessions?.getSession.bind(sessions);

  const configured = Boolean(
    verify
    && read
    && config
    && typeof config.jwtKey === "string"
    && config.jwtKey.trim().length > 0
    && typeof config.issuer === "string"
    && config.issuer.startsWith("https://")
    && config.authorizedParties.length > 0
    && config.authorizedParties.every(
      party => typeof party === "string"
        && party.length > 0,
    ),
  );

  return Object.freeze({
    async verifyToken(
      credential: string,
    ): Promise<ClerkTokenVerification> {
      if (
        !configured
        || !verify
        || !config
      ) return unavailable;

      if (!isSessionCredential(credential)) {
        return denied;
      }

      try {
        const claims = await verify(credential, {
          jwtKey: config.jwtKey,
          issuer: config.issuer,
          authorizedParties: [
            ...config.authorizedParties,
          ],
          clockSkewInMs: 0,
        });

        // Backend SDK 3.36.0 returns the verified
        // payload directly. Do not accept unknown shapes.
        if (
          !record(claims)
          || claims.iss !== config.issuer
          || typeof claims.azp !== "string"
          || !config.authorizedParties.includes(
            claims.azp,
          )
          || typeof claims.sub !== "string"
          || typeof claims.sid !== "string"
          || claims.errors !== undefined
        ) return denied;

        return Object.freeze({
          status: "VERIFIED",
          claims: structuredClone(claims),
        });
      } catch (error) {
        if (
          record(error)
          && typeof error.reason === "string"
          && credentialRejections.has(error.reason)
        ) return denied;

        return unavailable;
      }
    },

    async readSession(sessionId: string): Promise<unknown> {
      if (!configured || !read) {
        throw new Error(
          "Clerk session authority unavailable",
        );
      }

      if (
        typeof sessionId !== "string"
        || !/^sess_[A-Za-z0-9_-]+$/.test(sessionId)
        || sessionId.length > 256
      ) {
        throw new Error("Invalid session identifier");
      }

      const session = await read(sessionId);

      if (!record(session)) return null;

      return Object.freeze({
        id: session.id,
        userId: session.userId,
        status: session.status,
        actor: structuredClone(session.actor),
      });
    },
  });
}