import { createPublicKey } from "node:crypto";

import {
  createClerkClient,
  verifyToken,
} from "@clerk/backend";

import type { PrismaClient } from "@prisma/client";

import {
  createCommunityMemberDashboard,
} from "./community-member-dashboard";

import {
  createMemberDashboardRequestHandler,
} from "./community-member-dashboard-request";

import {
  createCommunityAuthenticationAuthority,
  type CommunityAuthenticationAuthority,
  type CommunityAuthenticationDecision,
} from "./clerk-community-authentication";

import {
  createClerkSdkTransport,
} from "./clerk-sdk-transport";

import {
  resolveFounderProductionBinding,
  type FounderProductionConfiguration,
  type FounderProductionBinding,
} from "./founder-registration-binding";

import {
  createFounderRegistrationService,
} from "./founder-registration-service";

import {
  createFounderRegistrationRequestHandler,
} from "./founder-registration-request";

type Admission = NonNullable<
  Parameters<typeof createFounderRegistrationRequestHandler>[1]
>;

const denied = Object.freeze({
  status: "DENIED" as const,
});

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

function record(value: unknown): value is Record<string, unknown> {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value);
}

function signingKeyId(credential: unknown): string | null {
  try {
    if (
      typeof credential !== "string" ||
      credential.length > 16384
    ) return null;

    const parts = credential.split(".");

    if (
      parts.length !== 3 ||
      !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))
    ) return null;

    const header: unknown = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    );

    if (
      !record(header) ||
      header.alg !== "RS256" ||
      header.typ !== "JWT" ||
      header.cat !== "cl_B7d4PD111AAA" ||
      typeof header.kid !== "string" ||
      !/^[A-Za-z0-9_-]{1,255}$/.test(header.kid)
    ) return null;

    return header.kid;
  } catch {
    return null;
  }
}

async function readKeys(
  url: string,
  secretKey?: string,
): Promise<unknown[]> {
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: {
      Accept: "application/json",
      ...(secretKey
        ? { Authorization: `Bearer ${secretKey}` }
        : {}),
    },
  });

  if (!response.ok) throw new Error("KEYS_UNAVAILABLE");

  const body: unknown = await response.json();

  if (
    !record(body) ||
    !Array.isArray(body.keys) ||
    body.keys.length > 64
  ) throw new Error("KEYS_INVALID");

  return body.keys;
}

function selectKey(keys: unknown[], kid: string) {
  const matching = keys.filter(
    key => record(key) && key.kid === kid,
  );

  if (matching.length !== 1) return null;

  const key = matching[0];

  if (
    !record(key) ||
    key.kty !== "RSA" ||
    (key.alg !== undefined && key.alg !== "RS256") ||
    (key.use !== undefined && key.use !== "sig") ||
    typeof key.n !== "string" ||
    typeof key.e !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(key.n) ||
    !/^[A-Za-z0-9_-]+$/.test(key.e) ||
    key.n.length > 1024 ||
    key.e.length > 16
  ) return null;

  return {
    kty: "RSA" as const,
    n: key.n,
    e: key.e,
  };
}

/**
 * Shared internal production community authentication.
 * Preserves the existing issuer, backend key correspondence,
 * verified email, live session and freshness requirements.
 */
function createBoundProductionAuthority(
  config: FounderProductionConfiguration,
  binding: FounderProductionBinding,
): CommunityAuthenticationAuthority {
  const client = createClerkClient({
    secretKey: config.secretKey,
    apiUrl: "https://api.clerk.com",
    apiVersion: "v1",
  });

  return Object.freeze({
      async verify(
        credential: unknown,
      ): Promise<CommunityAuthenticationDecision> {
        const kid = signingKeyId(credential);

        if (!kid) return denied;

        try {
          const [frontend, backend] = await Promise.all([
            readKeys(
              `${binding.issuer}/.well-known/jwks.json`,
            ),
            readKeys(
              "https://api.clerk.com/v1/jwks",
              config.secretKey,
            ),
          ]);

          const front = selectKey(frontend, kid);
          const back = selectKey(backend, kid);

          if (
            !front ||
            !back ||
            front.n !== back.n ||
            front.e !== back.e
          ) return unavailable;

          const publicKey = createPublicKey({
            key: front,
            format: "jwk",
          });

          if (
            publicKey.asymmetricKeyType !== "rsa" ||
            ![2048, 3072].includes(
              publicKey.asymmetricKeyDetails?.modulusLength ?? 0,
            )
          ) return unavailable;

          let deadline = 0;

          const transport = createClerkSdkTransport(
            { verifyToken },
            {
              async getSession(id) {
                const session =
                  await client.sessions.getSession(id);

                if (
                  !Number.isSafeInteger(session.expireAt) ||
                  !Number.isSafeInteger(session.abandonAt)
                ) return null;

                deadline = Math.min(
                  session.expireAt,
                  session.abandonAt,
                );

                return deadline > Date.now()
                  && deadline <= 8640000000000000
                  ? session
                  : null;
              },
            },
            {
              issuer: binding.issuer,
              authorizedParties: binding.authorizedParties,
              jwtKey: publicKey.export({
                type: "spki",
                format: "pem",
              }).toString(),
            },
          );

          const observer =
            createCommunityAuthenticationAuthority(
              transport,
              {
                getUser: subject =>
                  client.users.getUser(subject),
              },
              binding,
            );

          const result = await observer.verify(credential);

          if (result.status !== "VERIFIED") return result;
          if (result.evidence.assertion.provider !== "clerk") return denied;

          const freshUntil = Math.min(
            deadline,
            Date.parse(result.evidence.freshUntil),
          );

          if (
            !Number.isFinite(freshUntil) ||
            freshUntil <= Date.now()
          ) return denied;

          return Object.freeze({
            status: "VERIFIED",
            evidence: Object.freeze({
              ...result.evidence,
              assertion: Object.freeze({
                ...result.evidence.assertion,
                provider: binding.policy.founderProvider,
              }),
              freshUntil: new Date(freshUntil).toISOString(),
            }),
          });
        } catch {
          return unavailable;
        }
      },
    });
}

/**
 * Internal production composition, not an activated route.
 *
 * The configured frontend issuer and authenticated backend
 * instance must independently return the same RSA signing key.
 * No request supplies issuer, founder, tenant or provider keys.
 *
 * Existing community verification and transactional membership
 * rules are reused. Privileged MFA is not involved or modified.
 *
 * Live certification, persistent issuer isolation, production
 * database permissions and a shared admission store remain
 * mandatory activation prerequisites.
 */
export function createProductionFounderRegistrationHandler(
  prisma?: PrismaClient,
  admission?: Admission,
  supplied?: FounderProductionConfiguration,
): (request: Request) => Promise<Response> {
  const disabled = createFounderRegistrationRequestHandler();

  try {
    if (!prisma || !admission || !supplied) return disabled;

    const config = Object.freeze({ ...supplied });
    const resolved = resolveFounderProductionBinding(config);

    if (resolved.status !== "BOUND") return disabled;

    const binding = resolved.binding;

    const authority = createBoundProductionAuthority(config, binding);

    return createFounderRegistrationRequestHandler(
      createFounderRegistrationService(
        prisma,
        authority,
        binding.policy,
        binding.issuer,
      ),
      admission,
      binding.applicationOrigin,
    );
  } catch {
    return disabled;
  }
}

/**
 * Founder commissioning dashboard composition only.
 *
 * Reuses the exact production authority used for registration.
 * During founder-only commissioning, no other verified subject
 * receives dashboard access.
 *
 * A separate admission dependency is mandatory. This factory
 * does not select a store, expose a route or activate registration.
 *
 * PUBLIC_OPEN dashboard access requires its own approved
 * production configuration and certification.
 */
export function createProductionFounderDashboardHandler(
  prisma?: PrismaClient,
  admission?: NonNullable<
    Parameters<typeof createMemberDashboardRequestHandler>[1]
  >,
  supplied?: FounderProductionConfiguration,
): (request: Request) => Promise<Response> {
  const disabled = createMemberDashboardRequestHandler();

  try {
    if (!prisma || !admission || !supplied) return disabled;

    const config = Object.freeze({ ...supplied });
    const resolved = resolveFounderProductionBinding(config);

    if (resolved.status !== "BOUND") return disabled;

    const binding = resolved.binding;
    const shared = createBoundProductionAuthority(config, binding);

    const founderOnly: CommunityAuthenticationAuthority =
      Object.freeze({
        async verify(
          credential: unknown,
        ): Promise<CommunityAuthenticationDecision> {
          const result = await shared.verify(credential);

          if (result.status !== "VERIFIED") return result;

          if (
            result.evidence.assertion.providerSubject !==
              binding.policy.founderProviderSubject
          ) return denied;

          return result;
        },
      });

    return createMemberDashboardRequestHandler(
      createCommunityMemberDashboard(
        prisma,
        founderOnly,
        binding.policy.tenantId,
        binding.issuer,
      ),
      admission,
      binding.applicationOrigin,
    );
  } catch {
    return disabled;
  }
}
