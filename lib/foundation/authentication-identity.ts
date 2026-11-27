import { canonicalMemberId } from "../domain/member.ts";

export const AUTHENTICATION_IDENTITY_STATUSES = ["ACTIVE", "REVOKED"] as const;
export type AuthenticationIdentityStatus = (typeof AUTHENTICATION_IDENTITY_STATUSES)[number];

export const AUTHENTICATION_PROVIDER_MAX_LENGTH = 100;
export const AUTHENTICATION_PROVIDER_SUBJECT_MAX_LENGTH = 255;
export const AUTHENTICATION_VERIFICATION_REFERENCE_MAX_LENGTH = 500;
export const AUTHENTICATION_REVOCATION_REASON_MAX_LENGTH = 500;

export type TrustedAuthenticationAssertion = Readonly<{
  actorKind: "HUMAN";
  purpose: "CUSTOMER_AUTHENTICATION";
  provider: string;
  providerSubject: string;
  verifiedAt: string;
  verificationReference: string;
  verifiedEmail?: boolean;
}>;

export type LinkAuthenticationIdentityInput = Readonly<{
  memberId: string;
  assertion: TrustedAuthenticationAssertion;
}>;

export type RevokeAuthenticationIdentityInput = Readonly<{
  provider: string;
  providerSubject: string;
  revokedAt: string;
  revocationReason: string;
}>;

export type AuthenticationIdentityRecord = Readonly<{
  id: string;
  memberId: string;
  provider: string;
  providerSubject: string;
  status: AuthenticationIdentityStatus;
  verifiedAt: string;
  verificationReference: string;
  revokedAt?: string;
  revocationReason?: string;
  createdAt: string;
  updatedAt: string;
}>;

export type AuthenticationIdentityDecision =
  | Readonly<{ established: true; memberId: string; identity: AuthenticationIdentityRecord }>
  | Readonly<{ established: false; reason: "NOT_ESTABLISHED" | "REVOKED" | "INVALID_MAPPING"; identity?: AuthenticationIdentityRecord }>;

export interface AuthenticationIdentityRepository {
  link(input: LinkAuthenticationIdentityInput): Promise<AuthenticationIdentityRecord>;
  resolve(provider: string, providerSubject: string): Promise<AuthenticationIdentityDecision>;
  listForMember(memberId: string): Promise<readonly AuthenticationIdentityRecord[]>;
  revoke(input: RevokeAuthenticationIdentityInput): Promise<AuthenticationIdentityDecision>;
}

function exactNonblank(value: unknown, maximum: number, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum || value.trim().length === 0 || value !== value.trim()) {
    throw new Error(`${label} must be an exact bounded nonblank value.`);
  }
  return value;
}

export function canonicalAuthenticationProvider(value: unknown): string {
  const provider = exactNonblank(value, AUTHENTICATION_PROVIDER_MAX_LENGTH, "provider");
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(provider)) throw new Error("provider is not a canonical provider key.");
  return provider;
}

export function exactProviderSubject(value: unknown): string {
  return exactNonblank(value, AUTHENTICATION_PROVIDER_SUBJECT_MAX_LENGTH, "providerSubject");
}

function exactTimestamp(value: unknown, label: string): string {
  const timestamp = exactNonblank(value, 64, label);
  if (Number.isNaN(Date.parse(timestamp))) throw new Error(`${label} must be a valid timestamp.`);
  return timestamp;
}

export function validateTrustedAuthenticationLink(input: LinkAuthenticationIdentityInput): LinkAuthenticationIdentityInput {
  if (input.assertion.actorKind !== "HUMAN" || input.assertion.purpose !== "CUSTOMER_AUTHENTICATION") {
    throw new Error("AuthenticationIdentity accepts verified HUMAN customer assertions only.");
  }
  return Object.freeze({
    memberId: canonicalMemberId(input.memberId),
    assertion: Object.freeze({
      actorKind: "HUMAN",
      purpose: "CUSTOMER_AUTHENTICATION",
      provider: canonicalAuthenticationProvider(input.assertion.provider),
      providerSubject: exactProviderSubject(input.assertion.providerSubject),
      verifiedAt: exactTimestamp(input.assertion.verifiedAt, "verifiedAt"),
      verificationReference: exactNonblank(input.assertion.verificationReference, AUTHENTICATION_VERIFICATION_REFERENCE_MAX_LENGTH, "verificationReference"),
      ...(input.assertion.verifiedEmail === undefined ? {} : { verifiedEmail: input.assertion.verifiedEmail }),
    }),
  });
}

export function validateAuthenticationRevocation(input: RevokeAuthenticationIdentityInput): RevokeAuthenticationIdentityInput {
  return Object.freeze({
    provider: canonicalAuthenticationProvider(input.provider),
    providerSubject: exactProviderSubject(input.providerSubject),
    revokedAt: exactTimestamp(input.revokedAt, "revokedAt"),
    revocationReason: exactNonblank(input.revocationReason, AUTHENTICATION_REVOCATION_REASON_MAX_LENGTH, "revocationReason"),
  });
}

export function authenticationIdentityDecision(value: unknown): AuthenticationIdentityDecision {
  if (value === null || value === undefined) return { established: false, reason: "NOT_ESTABLISHED" };
  if (typeof value !== "object") return { established: false, reason: "INVALID_MAPPING" };
  const row = value as Partial<AuthenticationIdentityRecord>;
  try {
    exactNonblank(row.id, 255, "AuthenticationIdentity.id");
    if (typeof row.memberId !== "string") throw new Error("memberId is missing.");
    const memberId = canonicalMemberId(row.memberId);
    canonicalAuthenticationProvider(row.provider);
    exactProviderSubject(row.providerSubject);
    exactTimestamp(row.verifiedAt, "verifiedAt");
    exactNonblank(row.verificationReference, AUTHENTICATION_VERIFICATION_REFERENCE_MAX_LENGTH, "verificationReference");
    exactTimestamp(row.createdAt, "createdAt");
    exactTimestamp(row.updatedAt, "updatedAt");
    if (row.status === "ACTIVE") {
      if (row.revokedAt || row.revocationReason) return { established: false, reason: "INVALID_MAPPING" };
      return { established: true, memberId, identity: row as AuthenticationIdentityRecord };
    }
    if (row.status === "REVOKED") {
      exactTimestamp(row.revokedAt, "revokedAt");
      exactNonblank(row.revocationReason, AUTHENTICATION_REVOCATION_REASON_MAX_LENGTH, "revocationReason");
      return { established: false, reason: "REVOKED", identity: row as AuthenticationIdentityRecord };
    }
  } catch {}
  return { established: false, reason: "INVALID_MAPPING" };
}
