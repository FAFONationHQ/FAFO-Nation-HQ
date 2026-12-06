import {
  canonicalAuthenticationProvider,
  exactProviderSubject,
} from "./authentication-identity";
import {
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
} from "../domain/authority-evidence";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export type SessionVerificationBinding = Readonly<{
  credentialFingerprint: string;
  evaluatedAt: string;
}>;

export type SessionVerificationQuery = Readonly<{
  credential: string;
  binding: SessionVerificationBinding;
}>;

export type VerifiedSessionEvidence = Readonly<{
  status: "VERIFIED";
  actorKind: "HUMAN";
  provider: string;
  providerSubject: string;
  sessionId: string;
  verificationReference: string;
  authorityId: string;
  authorityVersion: number;
  authenticatedAt: string;
  verifiedAt: string;
  freshUntil: string;
  binding: SessionVerificationBinding;
}>;

export type SessionVerificationDecision =
  | VerifiedSessionEvidence
  | Readonly<{ status: "DENIED" | "UNAVAILABLE" }>;

export interface SessionVerificationAuthority {
  verify(
    query: SessionVerificationQuery,
  ): Promise<SessionVerificationDecision>;
}

export type SessionEvidenceResult =
  | Readonly<{
      status: "EVIDENCE_VALID";
      evidence: VerifiedSessionEvidence;
    }>
  | Readonly<{
      status: "DENIED" | "INVALID" | "UNAVAILABLE";
    }>;

export const unavailableSessionVerificationAuthority:
  SessionVerificationAuthority = Object.freeze({
    async verify() {
      return Object.freeze({ status: "UNAVAILABLE" as const });
    },
  });

/**
 * Internal evidence validation only.
 * Provider authenticity and credential verification remain
 * responsibilities of independently trusted server composition.
 * Raw credentials never enter returned evidence.
 */
export async function validateVerifiedSessionEvidence(
  credential: unknown,
  evaluatedAt: string,
  authority?: SessionVerificationAuthority,
): Promise<SessionEvidenceResult> {
  const invalid = Object.freeze({ status: "INVALID" as const });
  const unavailable = Object.freeze({
    status: "UNAVAILABLE" as const,
  });

  if (
    typeof credential !== "string"
    || credential.length === 0
    || credential.length > 16384
    || credential !== credential.trim()
    || /[\u0000-\u001f\u007f]/.test(credential)
    || !authorityEvidenceTimestampIsValid(evaluatedAt)
  ) return invalid;

  if (!authority) return unavailable;

  const binding: SessionVerificationBinding = Object.freeze({
    credentialFingerprint: createHash("sha256")
      .update("nrdc-session-evidence-v1\0")
      .update(credential, "utf8")
      .digest("hex"),
    evaluatedAt,
  });

  const query = Object.freeze({ credential, binding });

  let decision: SessionVerificationDecision;

  try {
    decision = structuredClone(await authority.verify(query));
  } catch {
    return unavailable;
  }

  try {
    if (!decision || typeof decision !== "object") {
      return invalid;
    }

    if (decision.status === "DENIED") {
      return Object.freeze({ status: "DENIED" });
    }

    if (decision.status === "UNAVAILABLE") return unavailable;
    if (decision.status !== "VERIFIED") return invalid;

    if (
      decision.actorKind !== "HUMAN"
      || !isDeepStrictEqual(decision.binding, binding)
      || canonicalAuthenticationProvider(decision.provider)
        !== decision.provider
      || exactProviderSubject(decision.providerSubject)
        !== decision.providerSubject
      || !authorityEvidenceIdentifierIsValid(decision.sessionId)
      || !authorityEvidenceIdentifierIsValid(
        decision.verificationReference,
      )
      || !authorityEvidenceIdentifierIsValid(decision.authorityId)
      || !Number.isSafeInteger(decision.authorityVersion)
      || decision.authorityVersion < 0
      || !authorityEvidenceTimestampIsValid(
        decision.authenticatedAt,
      )
      || !authorityEvidenceTimestampIsValid(decision.verifiedAt)
      || !authorityEvidenceTimestampIsValid(decision.freshUntil)
    ) return invalid;

    const authenticated = Date.parse(decision.authenticatedAt);
    const verified = Date.parse(decision.verifiedAt);
    const evaluated = Date.parse(evaluatedAt);
    const expires = Date.parse(decision.freshUntil);

    if (
      ![authenticated, verified, evaluated, expires]
        .every(Number.isFinite)
      || authenticated > verified
      || verified > evaluated
      || evaluated >= expires
    ) return invalid;

    const evidence: VerifiedSessionEvidence = Object.freeze({
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: decision.provider,
      providerSubject: decision.providerSubject,
      sessionId: decision.sessionId,
      verificationReference: decision.verificationReference,
      authorityId: decision.authorityId,
      authorityVersion: decision.authorityVersion,
      authenticatedAt: decision.authenticatedAt,
      verifiedAt: decision.verifiedAt,
      freshUntil: decision.freshUntil,
      binding,
    });

    return Object.freeze({
      status: "EVIDENCE_VALID",
      evidence,
    });
  } catch {
    return invalid;
  }
}