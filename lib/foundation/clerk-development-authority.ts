import { createPublicKey } from "node:crypto";
import {
  createClerkClient,
  verifyToken,
} from "@clerk/backend";

import {
  createClerkSdkTransport,
} from "./clerk-sdk-transport";

import {
  createClerkSessionObservationAuthority,
} from "./clerk-session-observation";

import type {
  ClerkObservationConfiguration,
} from "./clerk-session-observation";

import type {
  PrivilegedSessionObservationAuthority,
} from "./privileged-session-verification";

export type ClerkDevelopmentConfiguration =
  ClerkObservationConfiguration & Readonly<{
    environment: "development";
    secretKey: string;
    jwtKey: string;
  }>;

const unavailable = Object.freeze({
  status: "UNAVAILABLE" as const,
});

const denied = Object.freeze({
  status: "DENIED" as const,
});

const disabledAuthority:
  PrivilegedSessionObservationAuthority =
    Object.freeze({
      async observe() {
        return unavailable;
      },
    });

function validOrigin(value: string): boolean {
  try {
    const url = new URL(value);

    return url.origin === value
      && (
        url.protocol === "https:"
        || (
          url.protocol === "http:"
          && (
            url.hostname === "localhost"
            || url.hostname === "127.0.0.1"
          )
        )
      );
  } catch {
    return false;
  }
}

function validIssuer(value: string): boolean {
  try {
    const url = new URL(value);

    return url.origin === value
      && url.protocol === "https:"
      && url.port === ""
      && url.hostname.endsWith(
        ".clerk.accounts.dev",
      );
  } catch {
    return false;
  }
}

function validDeadline(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value > 0
    && value <= 8640000000000000;
}

/**
 * Explicit development-only provider composition.
 *
 * Configuration must be supplied by trusted server code.
 * No implicit environment fallback, provisioning, route
 * activation, production credentials or permission grants.
 *
 * The signing key, issuer and secret key must belong
 * to the same separately qualified Clerk instance.
 */
export function createClerkDevelopmentAuthority(
  supplied?: ClerkDevelopmentConfiguration,
): PrivilegedSessionObservationAuthority {
  try {
    if (
      !supplied
      || supplied.environment !== "development"
      || typeof supplied.secretKey !== "string"
      || !/^sk_test_[A-Za-z0-9_-]+$/.test(
        supplied.secretKey,
      )
      || !validIssuer(supplied.issuer)
      || !Array.isArray(supplied.authorizedParties)
      || supplied.authorizedParties.length === 0
      || !supplied.authorizedParties.every(validOrigin)
      || typeof supplied.jwtKey !== "string"
    ) return disabledAuthority;

    const key = createPublicKey(supplied.jwtKey);

    if (
      key.asymmetricKeyType !== "rsa"
      || ![2048, 3072].includes(
        key.asymmetricKeyDetails?.modulusLength ?? 0,
      )
    ) return disabledAuthority;

    const config = Object.freeze({
      ...supplied,
      jwtKey: key.export({
        type: "spki",
        format: "pem",
      }).toString(),
      authorizedParties: Object.freeze([
        ...supplied.authorizedParties,
      ]),
    });

    const client = createClerkClient({
      secretKey: config.secretKey,
      apiUrl: "https://api.clerk.com",
      apiVersion: "v1",
    });

    return Object.freeze({
      async observe(query) {
        try {
          // Request-local deadline: never reused across
          // concurrent observations or later requests.
          let sessionDeadline = 0;

          const transport = createClerkSdkTransport(
            { verifyToken },
            {
              async getSession(sessionId) {
                const session =
                  await client.sessions.getSession(
                    sessionId,
                  );

                if (
                  !validDeadline(session.expireAt)
                  || !validDeadline(session.abandonAt)
                ) return null;

                sessionDeadline = Math.min(
                  session.expireAt,
                  session.abandonAt,
                );

                if (
                  sessionDeadline <= Date.now()
                ) return null;

                return session;
              },
            },
            config,
          );

          const observer =
            createClerkSessionObservationAuthority(
              transport,
              config,
            );

          const observation =
            await observer.observe(query);

          if (
            observation.status !== "VERIFIED"
          ) return observation;

          const deadline = Math.min(
            Date.parse(
              observation.session.freshUntil,
            ),
            sessionDeadline,
          );

          if (
            !validDeadline(deadline)
            || deadline <= Date.now()
            || deadline <= Date.parse(
              query.binding.evaluatedAt,
            )
          ) return denied;

          return Object.freeze({
            ...observation,
            session: Object.freeze({
              ...observation.session,
              freshUntil:
                new Date(deadline).toISOString(),
            }),
          });
        } catch {
          return unavailable;
        }
      },
    } satisfies PrivilegedSessionObservationAuthority);
  } catch {
    return disabledAuthority;
  }
}