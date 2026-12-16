import { createHash } from "node:crypto";

import {
  deriveAdministratorOperationSnapshot,
} from "./administrator-operation-fingerprint";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  evaluateExecutionEvidenceFreshness,
} from "./execution-evidence-freshness";

import {
  restrictedAdministratorExecutionPolicy,
  restrictedAdministratorOperationProofPolicy,
} from "./restricted-administrator-policy";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  canonicalAuthenticationProvider,
  exactProviderSubject,
} from "./authentication-identity";

import {
  validatePermissionGrantScope,
} from "./tenant-permission-lifecycle";

const validVersion = (value: number): boolean =>
  Number.isSafeInteger(value)
  && value >= 0
  && !Object.is(value, -0);

/**
 * Internal deterministic context binding.
 *
 * Identifies an operation and its associated evidence snapshot.
 * Does not authenticate evidence, issue a proof, establish device
 * trust or authorize execution. Freshness is assessed at the
 * recorded evaluation time, not asserted for the present time.
 */
export function deriveAdministratorContextSnapshot(
  suppliedOperation: unknown,
  suppliedAdministrator: ExecutionEvidenceCandidate,
): Readonly<{
  operationFingerprint: string;
  contextFingerprint: string;
  operationCanonical: string;
  contextCanonical: string;
}> {
  const { operation, fingerprint, canonical: operationCanonical } =
    deriveAdministratorOperationSnapshot(suppliedOperation);

  const administrator = structuredClone(suppliedAdministrator);
  const { session, grant } = administrator;
  const policy = restrictedAdministratorOperationProofPolicy;

  const scope = validatePermissionGrantScope({
    tenantId: administrator.tenantId,
    memberId: administrator.memberId,
    membershipId: administrator.membershipId,
    permission: "permission.manage",
  });

  if (
    !scope
    || scope.tenantId !== policy.tenantId
    || scope.tenantId !== operation.tenantId
    || scope.tenantId !== administrator.tenantId
    || scope.memberId !== administrator.memberId
    || scope.membershipId !== administrator.membershipId
    || administrator.permission !== "permission.manage"
    || grant.status !== "GRANTED"
    || grant.grantVersion !== 0
    || Object.is(grant.grantVersion, -0)
    || grant.binding.tenantId !== scope.tenantId
    || grant.binding.memberId !== scope.memberId
    || grant.binding.membershipId !== scope.membershipId
    || grant.binding.permission !== "permission.manage"
    || session.status !== "VERIFIED"
    || session.actorKind !== "HUMAN"
    || canonicalAuthenticationProvider(session.provider)
      !== session.provider
    || exactProviderSubject(session.providerSubject)
      !== session.providerSubject
    || ![
      administrator.identityId,
      session.sessionId,
      session.verificationReference,
      session.authorityId,
      grant.authorityId,
      grant.grantId,
    ].every(authorityEvidenceIdentifierIsValid)
    || !validVersion(session.authorityVersion)
    || !validVersion(grant.authorityVersion)
    || typeof session.binding.credentialFingerprint !== "string"
    || !/^[a-f0-9]{64}$/.test(
      session.binding.credentialFingerprint,
    )
    || session.binding.credentialFingerprint.length !== 64
  ) {
    throw new Error("INVALID_ADMINISTRATOR_CONTEXT");
  }

  const freshness = evaluateExecutionEvidenceFreshness(
    session,
    grant,
    administrator.evaluatedAt,
    restrictedAdministratorExecutionPolicy,
  );

  if (freshness.status !== "FRESH") {
    throw new Error("INVALID_ADMINISTRATOR_CONTEXT_FRESHNESS");
  }

  const canonical = JSON.stringify([
    "nrdc-administrator-context-v1",
    policy.policyVersion,
    fingerprint,
    administrator.tenantId,
    administrator.identityId,
    administrator.memberId,
    administrator.membershipId,
    administrator.permission,
    session.provider,
    session.providerSubject,
    session.sessionId,
    session.authorityId,
    session.authorityVersion,
    session.verificationReference,
    session.binding.credentialFingerprint,
    session.binding.evaluatedAt,
    session.authenticatedAt,
    session.verifiedAt,
    session.freshUntil,
    grant.authorityId,
    grant.authorityVersion,
    grant.grantId,
    grant.grantVersion,
    grant.effectiveAt,
    grant.binding.evaluatedAt,
    grant.freshUntil,
    administrator.evaluatedAt,
  ]);

  return Object.freeze({
    operationFingerprint: fingerprint,
    operationCanonical,
    contextCanonical: canonical,
    contextFingerprint: createHash("sha256")
      .update(canonical, "utf8")
      .digest("hex"),
  });
}

/**
 * Compatibility interface.
 * Original binding consumers retain the exact established shape.
 *
 * Snapshot material is not authentication or executable authority.
 */
export function deriveAdministratorContextBinding(
  suppliedOperation: unknown,
  suppliedAdministrator: ExecutionEvidenceCandidate,
): Readonly<{
  operationFingerprint: string;
  contextFingerprint: string;
}> {
  const { operationFingerprint, contextFingerprint } =
    deriveAdministratorContextSnapshot(
      suppliedOperation,
      suppliedAdministrator,
    );

  return Object.freeze({
    operationFingerprint,
    contextFingerprint,
  });
}


/**
 * Reconstruct an original, independently retained context.
 *
 * Canonical bytes and fingerprints are rederived through the
 * established validation functions. This proves internal
 * consistency only, not trusted storage provenance, current
 * session freshness, signature validity or execution authority.
 */
export function restoreAdministratorContextSnapshot(
  retained: Readonly<{
    operationCanonical: string;
    contextCanonical: string;
    operationFingerprint: string;
    contextFingerprint: string;
  }>,
): Readonly<{
  operation: ReturnType<
    typeof deriveAdministratorOperationSnapshot
  >["operation"];
  administrator: ExecutionEvidenceCandidate;
}> {
  if (
    !retained
    || typeof retained.operationCanonical !== "string"
    || typeof retained.contextCanonical !== "string"
    || typeof retained.operationFingerprint !== "string"
    || typeof retained.contextFingerprint !== "string"
    || retained.operationCanonical.length === 0
    || retained.contextCanonical.length === 0
    || Buffer.byteLength(retained.operationCanonical, "utf8") > 8192
    || Buffer.byteLength(retained.contextCanonical, "utf8") > 16384
    || !/^[a-f0-9]{64}$/.test(retained.operationFingerprint)
    || !/^[a-f0-9]{64}$/.test(retained.contextFingerprint)
  ) {
    throw new Error("INVALID_RETAINED_ADMINISTRATOR_CONTEXT");
  }

  // Copy only the exact supported persisted fields.
  const snapshot = Object.freeze({
    operationCanonical: retained.operationCanonical,
    contextCanonical: retained.contextCanonical,
    operationFingerprint: retained.operationFingerprint,
    contextFingerprint: retained.contextFingerprint,
  });

  const operationFields: unknown =
    JSON.parse(snapshot.operationCanonical);

  const contextFields: unknown =
    JSON.parse(snapshot.contextCanonical);

  if (
    !Array.isArray(operationFields)
    || operationFields.length !== 9
    || !Array.isArray(contextFields)
    || contextFields.length !== 27
  ) {
    throw new Error("INVALID_RETAINED_CONTEXT_SHAPE");
  }

  function textAt(fields: readonly unknown[], index: number): string {
    const value = fields[index];

    if (typeof value !== "string") {
      throw new Error("INVALID_RETAINED_CONTEXT_FIELD");
    }

    return value;
  }

  function versionAt(fields: readonly unknown[], index: number): number {
    const value = fields[index];

    if (
      typeof value !== "number"
      || !validVersion(value)
    ) {
      throw new Error("INVALID_RETAINED_CONTEXT_VERSION");
    }

    return value;
  }

  if (
    operationFields[0] !== "nrdc-administrator-operation-v1"
    || contextFields[0] !== "nrdc-administrator-context-v1"
    || contextFields[1] !==
      restrictedAdministratorOperationProofPolicy.policyVersion
    || contextFields[2] !== snapshot.operationFingerprint
    || contextFields[7] !== "permission.manage"
  ) {
    throw new Error("RETAINED_CONTEXT_DOMAIN_MISMATCH");
  }

  const operation = deriveAdministratorOperationSnapshot({
    tenantId: textAt(operationFields, 1),
    memberId: textAt(operationFields, 2),
    membershipId: textAt(operationFields, 3),
    permission: textAt(operationFields, 4),
    grantId: textAt(operationFields, 5),
    operationId: textAt(operationFields, 6),
    action: textAt(operationFields, 7),
    expectedVersion: operationFields[8],
  }).operation;

  const tenantId = textAt(contextFields, 3);
  const identityId = textAt(contextFields, 4);
  const memberId = textAt(contextFields, 5);
  const membershipId = textAt(contextFields, 6);

  const administrator: ExecutionEvidenceCandidate = Object.freeze({
    tenantId,
    identityId,
    memberId,
    membershipId,
    permission: "permission.manage" as const,
    evaluatedAt: textAt(contextFields, 26),

    session: Object.freeze({
      status: "VERIFIED" as const,
      actorKind: "HUMAN" as const,
      provider: textAt(contextFields, 8),
      providerSubject: textAt(contextFields, 9),
      sessionId: textAt(contextFields, 10),
      authorityId: textAt(contextFields, 11),
      authorityVersion: versionAt(contextFields, 12),
      verificationReference: textAt(contextFields, 13),
      authenticatedAt: textAt(contextFields, 16),
      verifiedAt: textAt(contextFields, 17),
      freshUntil: textAt(contextFields, 18),

      binding: Object.freeze({
        credentialFingerprint: textAt(contextFields, 14),
        evaluatedAt: textAt(contextFields, 15),
      }),
    }),

    grant: Object.freeze({
      status: "GRANTED" as const,
      authorityId: textAt(contextFields, 19),
      authorityVersion: versionAt(contextFields, 20),
      grantId: textAt(contextFields, 21),
      grantVersion: versionAt(contextFields, 22),
      effectiveAt: textAt(contextFields, 23),
      freshUntil: textAt(contextFields, 25),

      binding: Object.freeze({
        tenantId,
        memberId,
        membershipId,
        permission: "permission.manage" as const,
        evaluatedAt: textAt(contextFields, 24),
      }),
    }),
  });

  const reconstructed = deriveAdministratorContextSnapshot(
    operation,
    administrator,
  );

  if (
    reconstructed.operationCanonical !== snapshot.operationCanonical
    || reconstructed.contextCanonical !== snapshot.contextCanonical
    || reconstructed.operationFingerprint !== snapshot.operationFingerprint
    || reconstructed.contextFingerprint !== snapshot.contextFingerprint
  ) {
    throw new Error("RETAINED_CANONICAL_CONTEXT_MISMATCH");
  }

  return Object.freeze({
    operation,
    administrator,
  });
}



/**
 * Compare independently obtained fresh evidence against
 * the original protected administrator context.
 *
 * Rotating session credential fingerprints and verification
 * references are not stable identity attributes.
 *
 * The caller must obtain fresh evidence from trusted server
 * composition after assertion verification. This function
 * cannot authenticate evidence provenance, verify signatures,
 * extend the original challenge lifetime or issue authority.
 */
export function matchesFreshAdministratorContext(
  retained: Parameters<
    typeof restoreAdministratorContextSnapshot
  >[0],
  suppliedFresh: ExecutionEvidenceCandidate,
  observedAt: string,
): boolean {
  try {
    const original = restoreAdministratorContextSnapshot(retained);
    const historical = original.administrator;
    const fresh = structuredClone(suppliedFresh);

    // Reuse existing scope, canonical and evidence validation.
    deriveAdministratorContextSnapshot(
      original.operation,
      fresh,
    );

    const freshness = evaluateExecutionEvidenceFreshness(
      fresh.session,
      fresh.grant,
      observedAt,
      restrictedAdministratorExecutionPolicy,
    );

    if (freshness.status !== "FRESH") return false;

    const stableFields = [
      "tenantId",
      "identityId",
      "memberId",
      "membershipId",
      "permission",
    ] as const;

    for (const field of stableFields) {
      if (historical[field] !== fresh[field]) return false;
    }

    const sessionFields = [
      "provider",
      "providerSubject",
      "sessionId",
      "authorityId",
      "authorityVersion",
      "actorKind",
      "status",
    ] as const;

    for (const field of sessionFields) {
      if (historical.session[field] !== fresh.session[field]) {
        return false;
      }
    }

    const grantFields = [
      "authorityId",
      "authorityVersion",
      "grantId",
      "grantVersion",
      "status",
    ] as const;

    for (const field of grantFields) {
      if (historical.grant[field] !== fresh.grant[field]) {
        return false;
      }
    }

    const sameInstant = (left: string, right: string): boolean => {
      const a = Date.parse(left);
      const b = Date.parse(right);

      return Number.isFinite(a)
        && Number.isFinite(b)
        && a === b;
    };

    if (
      !sameInstant(
        historical.session.authenticatedAt,
        fresh.session.authenticatedAt,
      )
      || !sameInstant(
        historical.grant.effectiveAt,
        fresh.grant.effectiveAt,
      )
    ) return false;

    const nonRegressing = [
      [historical.evaluatedAt, fresh.evaluatedAt],
      [historical.session.verifiedAt, fresh.session.verifiedAt],
      [
        historical.session.binding.evaluatedAt,
        fresh.session.binding.evaluatedAt,
      ],
      [
        historical.grant.binding.evaluatedAt,
        fresh.grant.binding.evaluatedAt,
      ],
    ] as const;

    const now = Date.parse(observedAt);

    if (!Number.isFinite(now)) return false;

    for (const [before, after] of nonRegressing) {
      const first = Date.parse(before);
      const latest = Date.parse(after);

      if (
        !Number.isFinite(first)
        || !Number.isFinite(latest)
        || latest < first
        || latest > now
      ) return false;
    }

    // This is a continuity comparison only. Independent
    // challenge expiry and signature verification remain mandatory.
    return true;
  } catch {
    return false;
  }
}
