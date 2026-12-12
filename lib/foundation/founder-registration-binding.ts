import { Buffer } from "node:buffer";
import { productionClerkProvider } from "./community-clerk-namespace";

import {
  canonicalTenantId,
} from "./tenant";

import {
  exactProviderSubject,
} from "./authentication-identity";

import type {
  RegistrationPolicy,
} from "./community-registration-policy";

export type FounderProductionConfiguration = Readonly<{
  environment: "production";
  registrationPhase: "FOUNDER_ONLY";
  issuer: string;
  applicationOrigin: string;
  publishableKey: string;
  secretKey: string;
  tenantId: string;
  founderProviderSubject: string;
}>;

export type FounderProductionBinding = Readonly<{
  environment: "production";
  issuer: string;
  applicationOrigin: string;
  authorizedParties: readonly string[];
  policy: RegistrationPolicy;
  maximumTokenLifetimeSeconds: number;
}>;

export type FounderBindingDecision =
  | Readonly<{
      status: "BOUND";
      binding: FounderProductionBinding;
    }>
  | Readonly<{ status: "UNAVAILABLE" }>;

const unavailable: FounderBindingDecision =
  Object.freeze({ status: "UNAVAILABLE" });

function productionOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();

    if (
      url.protocol !== "https:" ||
      url.origin !== value ||
      url.port ||
      url.username ||
      url.password ||
      hostname.endsWith(".") ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "clerk.accounts.dev" ||
      hostname.endsWith(".clerk.accounts.dev") ||
      hostname.includes(":") ||
      !hostname.includes(".") ||
      /^[\d.]+$/.test(hostname)
    ) return false;

    return true;
  } catch {
    return false;
  }
}

function publishableKeyIssuer(key: string): string | null {
  try {
    if (
      typeof key !== "string" ||
      key.length > 2048 ||
      !/^pk_live_[A-Za-z0-9+/_-]+={0,2}$/.test(key)
    ) return null;

    const encoded = key.slice(8);
    const bytes = Buffer.from(encoded, "base64");

    const canonical = encoded
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .replace(/=+$/, "");

    if (
      bytes.toString("base64").replace(/=+$/, "")
      !== canonical
    ) return null;

    const decoded = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(bytes);

    if (
      !decoded.endsWith("$") ||
      decoded.slice(0, -1).includes("$")
    ) return null;

    const domain = decoded.slice(0, -1);

    if (!/^[a-z0-9.-]+$/.test(domain)) {
      return null;
    }

    return "https://" + domain;
  } catch {
    return null;
  }
}

/**
 * Trusted server configuration boundary only.
 *
 * Establishes one declared production issuer and one
 * explicitly configured founder subject for a tenant.
 *
 * This is NOT proof of provider ownership, key-pair
 * correspondence, live identity or deployment readiness.
 * Those must be established before constructing a live
 * production authentication authority.
 *
 * Returned data contains no secret or publishable key.
 * No route, network access or persistence is performed.
 */
export function resolveFounderProductionBinding(
  supplied?: FounderProductionConfiguration,
): FounderBindingDecision {
  try {
    if (
      !supplied ||
      supplied.environment !== "production" ||
      supplied.registrationPhase !== "FOUNDER_ONLY" ||
      !productionOrigin(supplied.issuer) ||
      !productionOrigin(supplied.applicationOrigin) ||
      typeof supplied.secretKey !== "string" ||
      supplied.secretKey.length > 2048 ||
      !/^sk_live_[A-Za-z0-9_-]+$/.test(supplied.secretKey) ||
      publishableKeyIssuer(supplied.publishableKey)
        !== supplied.issuer
    ) return unavailable;

    if (
      typeof supplied.founderProviderSubject !== "string" ||
      !/^user_[A-Za-z0-9_-]+$/.test(
        supplied.founderProviderSubject,
      )
    ) return unavailable;

    const policy: RegistrationPolicy = Object.freeze({
      tenantId: canonicalTenantId(supplied.tenantId),
      phase: "FOUNDER_ONLY",
      founderProvider: productionClerkProvider(supplied.issuer),
      founderProviderSubject: exactProviderSubject(
        supplied.founderProviderSubject,
      ),
    });

    const binding: FounderProductionBinding =
      Object.freeze({
        environment: "production",
        issuer: supplied.issuer,
        applicationOrigin: supplied.applicationOrigin,
        authorizedParties: Object.freeze([
          supplied.applicationOrigin,
        ]),
        policy,
        maximumTokenLifetimeSeconds: 120,
      });

    return Object.freeze({
      status: "BOUND",
      binding,
    });
  } catch {
    return unavailable;
  }
}