import { createHash, createPublicKey } from "node:crypto";
import { createClerkClient, verifyToken } from "@clerk/backend";
import { createClerkSdkTransport } from "./clerk-sdk-transport";
import type { ClerkObservationTransport } from "./clerk-session-observation";
import type { ClerkDevelopmentConfiguration } from "./clerk-development-authority";
import type { CommunityRegistrationEvidence } from "./community-registration-transaction";

export type CommunityAuthenticationDecision =
  | Readonly<{ status: "VERIFIED"; evidence: CommunityRegistrationEvidence }>
  | Readonly<{ status: "DENIED" | "UNAVAILABLE" }>;

export interface CommunityAuthenticationAuthority {
  verify(credential: unknown): Promise<CommunityAuthenticationDecision>;
}

type Configuration = Readonly<{
  issuer: string;
  authorizedParties: readonly string[];
  maximumTokenLifetimeSeconds: number;
}>;

type UserReader = { getUser(subject: string): Promise<unknown> };

const denied = Object.freeze({ status: "DENIED" as const });
const unavailable = Object.freeze({ status: "UNAVAILABLE" as const });
const disabled: CommunityAuthenticationAuthority = Object.freeze({
  async verify() { return unavailable; }
});

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function integer(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function identifier(v: unknown, prefix: string): v is string {
  return typeof v === "string" &&
    v.length > prefix.length && v.length <= 255 &&
    v.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(v);
}

function origin(v: string): boolean {
  try {
    const u = new URL(v);
    return u.origin === v &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(u.hostname)));
  } catch { return false; }
}

/**
 * Trusted server composition only.
 * Ordinary community evidence is not privileged MFA evidence.
 */
export function createCommunityAuthenticationAuthority(
  transport?: ClerkObservationTransport,
  users?: UserReader,
  configuration?: Configuration,
): CommunityAuthenticationAuthority {
  if (!transport || !users || !configuration) return disabled;

  const c = Object.freeze({
    ...configuration,
    authorizedParties: Object.freeze([...configuration.authorizedParties])
  });

  if (
    !origin(c.issuer) ||
    !c.issuer.startsWith("https:") ||
    !c.authorizedParties.length ||
    !c.authorizedParties.every(origin) ||
    !integer(c.maximumTokenLifetimeSeconds) ||
    !c.maximumTokenLifetimeSeconds
  ) return disabled;

  return Object.freeze({
    async verify(credential: unknown): Promise<CommunityAuthenticationDecision> {
      try {
        if (
          typeof credential !== "string" ||
          !credential.length ||
          credential.length > 16384 ||
          credential.trim() !== credential ||
          /[\u0000-\u001f\u007f]/.test(credential)
        ) return denied;

        const result = await transport.verifyToken(credential);

        if (result.status === "UNAVAILABLE") return unavailable;

        if (
          result.status !== "VERIFIED" ||
          !record(result.claims)
        ) return denied;

        const p = result.claims;

        if (
          p.iss !== c.issuer ||
          typeof p.azp !== "string" ||
          !c.authorizedParties.includes(p.azp) ||
          p.v !== 2 ||
          p.act !== undefined ||
          (p.sts !== undefined && p.sts !== "active") ||
          !identifier(p.sub,"user_") ||
          !identifier(p.sid,"sess_") ||
          !integer(p.iat) ||
          !integer(p.exp) ||
          !integer(p.nbf) ||
          !Array.isArray(p.fva) ||
          p.fva.length !== 2 ||
          !integer(p.fva[0]) ||
          !(p.fva[1] === -1 || integer(p.fva[1]))
        ) return denied;

        const issued = p.iat * 1000;
        const expires = p.exp * 1000;
        const nbf = p.nbf * 1000;
        const now = Date.now();

        if (
          ![issued, expires, nbf].every(Number.isSafeInteger) ||
          issued > now || nbf > now ||
          expires <= now || expires <= issued ||
          p.exp - p.iat > c.maximumTokenLifetimeSeconds
        ) return denied;

        const user = await users.getUser(p.sub);

        if (
          !record(user) ||
          user.id !== p.sub ||
          user.banned !== false ||
          user.locked !== false ||
          !identifier(user.primaryEmailAddressId,"idn_") ||
          !Array.isArray(user.emailAddresses)
        ) return denied;

        const addresses = user.emailAddresses.filter(
          (a: unknown): a is Record<string, unknown> =>
            record(a) && a.id === user.primaryEmailAddressId
        );

        if (addresses.length !== 1) return denied;

        const email = addresses[0];

        if (
          !record(email.verification) ||
          email.verification.status !== "verified" ||
          typeof email.emailAddress !== "string" ||
          email.emailAddress.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.emailAddress)
        ) return denied;

        const session = await transport.readSession(p.sid);

        if (
          !record(session) ||
          session.id !== p.sid ||
          session.userId !== p.sub ||
          session.status !== "active" ||
          session.actor !== null ||
          Date.now() >= expires
        ) return denied;

        const reference = createHash("sha256")
          .update("nrdc-community-auth-v1\0")
          .update(c.issuer)
          .update("\0")
          .update(credential)
          .digest("hex");

        return Object.freeze({
          status: "VERIFIED",
          evidence: Object.freeze({
            assertion: Object.freeze({
              actorKind: "HUMAN",
              purpose: "CUSTOMER_AUTHENTICATION",
              provider: "clerk",
              providerSubject: p.sub,
              verifiedAt: new Date().toISOString(),
              verificationReference: reference,
              verifiedEmail: true
            }),
            verifiedEmail: email.emailAddress,
            freshUntil: new Date(expires).toISOString()
          })
        });
      } catch { return unavailable; }
    }
  });
}

/**
 * Development only.
 * No production credentials, routes or permissions.
 */
export function createClerkCommunityDevelopmentAuthority(
  supplied?: ClerkDevelopmentConfiguration
): CommunityAuthenticationAuthority {
  try {
    if (
      !supplied ||
      supplied.environment !== "development" ||
      !/^sk_test_[A-Za-z0-9_-]+$/.test(supplied.secretKey)
    ) return disabled;

    const issuer = new URL(supplied.issuer);

    if (
      issuer.origin !== supplied.issuer ||
      issuer.protocol !== "https:" ||
      issuer.port ||
      !issuer.hostname.endsWith(".clerk.accounts.dev") ||
      !supplied.authorizedParties.length ||
      !supplied.authorizedParties.every(origin)
    ) return disabled;

    const key = createPublicKey(supplied.jwtKey);

    if (
      key.asymmetricKeyType !== "rsa" ||
      ![2048,3072].includes(key.asymmetricKeyDetails?.modulusLength ?? 0)
    ) return disabled;

    const config = Object.freeze({
      ...supplied,
      jwtKey: key.export({ type:"spki", format:"pem" }).toString(),
      authorizedParties: Object.freeze([...supplied.authorizedParties])
    });

    const client = createClerkClient({
      secretKey: config.secretKey,
      apiUrl: "https://api.clerk.com",
      apiVersion: "v1"
    });

    return Object.freeze({
      async verify(credential: unknown): Promise<CommunityAuthenticationDecision> {
        let deadline = 0;

        const transport = createClerkSdkTransport(
          { verifyToken },
          {
            async getSession(id) {
              const session = await client.sessions.getSession(id);

              if (
                !integer(session.expireAt) ||
                !integer(session.abandonAt)
              ) return null;

              deadline = Math.min(session.expireAt, session.abandonAt);

              return deadline > Date.now() &&
                deadline <= 8640000000000000 ? session : null;
            }
          },
          config
        );

        const result = await createCommunityAuthenticationAuthority(
          transport,
          { getUser: id => client.users.getUser(id) },
          config
        ).verify(credential);

        if (result.status !== "VERIFIED") return result;

        const freshUntil = Math.min(
          deadline,
          Date.parse(result.evidence.freshUntil)
        );

        if (
          !Number.isFinite(freshUntil) ||
          freshUntil <= Date.now()
        ) return denied;

        return Object.freeze({
          status: "VERIFIED",
          evidence: Object.freeze({
            ...result.evidence,
            freshUntil: new Date(freshUntil).toISOString()
          })
        });
      }
    });
  } catch { return disabled; }
}