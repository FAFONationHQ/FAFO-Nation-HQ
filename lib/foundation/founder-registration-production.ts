import { createPublicKey } from "node:crypto";

import {
  createClerkClient,
  verifyToken,
} from "@clerk/backend";

import type { PrismaClient } from "@prisma/client";
import {
  createClerkSessionObservationAuthority,
  type ClerkObservationConfiguration,
} from "./clerk-session-observation";
import type {
  PrivilegedSessionObservationAuthority,
} from "./privileged-session-verification";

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

  console.warn("NRDC_DASH_TRACE JWKS_HTTP",
    secretKey ? "BACKEND" : "FRONTEND",
    response.status);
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


async function createBoundProductionTransport(
  config: FounderProductionConfiguration,
  binding: FounderProductionBinding,
  client: ReturnType<typeof createClerkClient>,
  kid: string,
) {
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

  console.warn("NRDC_DASH_TRACE JWKS_SELECTION",
    JSON.stringify({
      frontend: !!front,
      backend: !!back,
      matching: !!front && !!back &&
        front.n === back.n && front.e === back.e,
    }));

  if (
    !front ||
    !back ||
    front.n !== back.n ||
    front.e !== back.e
  ) return null;

  const publicKey = createPublicKey({
    key: front,
    format: "jwk",
  });

  if (
    publicKey.asymmetricKeyType !== "rsa" ||
    ![2048, 3072].includes(
      publicKey.asymmetricKeyDetails?.modulusLength ?? 0,
    )
  ) return null;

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


  return { transport, getDeadline: () => deadline };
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

        console.warn("NRDC_DASH_TRACE TOKEN_HEADER",
          kid ? "PASS" : "DENIED");
        if (!kid) return denied;

        try {

          const material = await createBoundProductionTransport(
            config, binding, client, kid,
          );
          console.warn("NRDC_DASH_TRACE BOUND_TRANSPORT",
            material ? "PASS" : "UNAVAILABLE");
          if (!material) return unavailable;
          const { transport } = material;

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
          console.warn("NRDC_DASH_TRACE COMMUNITY_AUTH",
            result.status);

          if (result.status !== "VERIFIED") return result;
          if (result.evidence.assertion.provider !== "clerk") return denied;

          const freshUntil = Math.min(
            material.getDeadline(),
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
          console.warn("NRDC_DASH_TRACE AUTH_EXCEPTION");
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


/**
 * Production founder MFA observation.
 * Shares canonical identity and transport with registration.
 * Establishes authentication evidence, never permission grants.
 */
export function createProductionFounderPrivilegedObservationAuthority(
  supplied?: FounderProductionConfiguration,
  authority?: Pick<ClerkObservationConfiguration,
    "authorityId" | "authorityVersion">,
): PrivilegedSessionObservationAuthority {
  const disabled: PrivilegedSessionObservationAuthority =
    Object.freeze({ async observe() { return unavailable; } });

  try {
    if (!supplied || !authority) return disabled;
    const config = Object.freeze({ ...supplied });
    const resolved = resolveFounderProductionBinding(config);
    if (resolved.status !== "BOUND") return disabled;
    const binding = resolved.binding;

    const observationConfig = Object.freeze({
      issuer: binding.issuer,
      authorizedParties: binding.authorizedParties,
      maximumTokenLifetimeSeconds: binding.maximumTokenLifetimeSeconds,
      authorityId: authority.authorityId,
      authorityVersion: authority.authorityVersion,
    });

    const client = createClerkClient({
      secretKey: config.secretKey,
      apiUrl: "https://api.clerk.com",
      apiVersion: "v1",
    });

    return Object.freeze({
      async observe(query) {
        try {
          const kid = signingKeyId(query.credential);
          if (!kid) return denied;

          const material = await createBoundProductionTransport(
            config, binding, client, kid,
          );
          if (!material) return unavailable;

          const founder = binding.policy.founderProviderSubject;
          const upstream = material.transport;

          const observer = createClerkSessionObservationAuthority({
            async verifyToken(credential) {
              const result = await upstream.verifyToken(credential);
              if (result.status !== "VERIFIED") return result;
              if (!record(result.claims) ||
                  result.claims.sub !== founder) return denied;
              return result;
            },
            async readSession(id) {
              const user = await client.users.getUser(founder);
              if (!user || user.id !== founder ||
                  user.banned !== false || user.locked !== false) {
                return null;
              }
              return upstream.readSession(id);
            },
          }, observationConfig);

          const result = await observer.observe(query);
          if (result.status !== "VERIFIED") return result;

          if (result.session.provider !== "clerk" ||
              result.factors.provider !== "clerk" ||
              result.session.providerSubject !== founder ||
              result.factors.providerSubject !== founder) return denied;

          const deadline = Math.min(
            material.getDeadline(),
            Date.parse(result.session.freshUntil),
          );

          if (!Number.isFinite(deadline) ||
              deadline <= Date.now() ||
              deadline <= Date.parse(query.binding.evaluatedAt)) {
            return denied;
          }

          const provider = binding.policy.founderProvider;

          return Object.freeze({
            status: "VERIFIED",
            session: Object.freeze({
              ...result.session,
              provider,
              freshUntil: new Date(deadline).toISOString(),
            }),
            factors: Object.freeze({
              ...result.factors,
              provider,
            }),
          });
        } catch {
          return unavailable;
        }
      },
    } satisfies PrivilegedSessionObservationAuthority);
  } catch {
    return disabled;
  }
}

/**
 * Verified first factor only. Never privileged MFA evidence.
 * Reuses production signing-key and live-session verification.
 */
export function createProductionFounderFirstFactorAuthority(
  supplied?: FounderProductionConfiguration,
) {
  const config = supplied ? Object.freeze({ ...supplied }) : undefined;
  const resolved = resolveFounderProductionBinding(config);

  return Object.freeze({
    async verify(credential: string) {
      try {
        if (!config || resolved.status !== "BOUND") return unavailable;
        const binding = resolved.binding;
        const kid = signingKeyId(credential);
        if (!kid) return denied;

        const client = createClerkClient({
          secretKey: config.secretKey,
          apiUrl: "https://api.clerk.com",
          apiVersion: "v1",
        });

        const material = await createBoundProductionTransport(
          config, binding, client, kid,
        );
        if (!material) return unavailable;

        let claims: Record<string, unknown> | undefined;
        const observer = createCommunityAuthenticationAuthority({
          async verifyToken(value) {
            const result = await material.transport.verifyToken(value);
            if (result.status !== "VERIFIED") return result;
            if (!record(result.claims) ||
                result.claims.sub !== binding.policy.founderProviderSubject) {
              return denied;
            }
            claims = result.claims;
            return result;
          },
          readSession: id => material.transport.readSession(id),
        }, {
          getUser: id => client.users.getUser(id),
        }, binding);

        const result = await observer.verify(credential);
        if (result.status !== "VERIFIED") return result;
        if (!claims || typeof claims.sid !== "string" ||
            typeof claims.iat !== "number" ||
            !Array.isArray(claims.fva)) return denied;

        const firstFactor = claims.iat * 1000 -
          (claims.fva[0] + 1) * 60000;

        const deadline = Math.min(
          material.getDeadline(),
          Date.parse(result.evidence.freshUntil),
        );

        if (!Number.isSafeInteger(firstFactor) ||
            firstFactor < 0 || firstFactor > Date.now() ||
            deadline <= Date.now() || !Number.isFinite(deadline)) {
          return denied;
        }

        return Object.freeze({
          status: "FIRST_FACTOR_VERIFIED" as const,
          provider: binding.policy.founderProvider,
          providerSubject: binding.policy.founderProviderSubject,
          tenantId: binding.policy.tenantId,
          sessionId: claims.sid,
          firstFactorVerifiedAt: new Date(firstFactor).toISOString(),
          freshUntil: new Date(deadline).toISOString(),
          verificationReference:
            result.evidence.assertion.verificationReference,
        });
      } catch {
        return unavailable;
      }
    },
  });
}
