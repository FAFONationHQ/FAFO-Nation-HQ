import { createHash, randomBytes } from "node:crypto";

import {
  deriveAdministratorContextBinding,
} from "./administrator-context-binding";

import {
  matchesAdministratorCredentialAnchor,
  type AdministratorCredentialAnchor,
  type AdministratorCredentialObservation,
} from "./administrator-credential-integrity";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  restrictedAdministratorOperationProofPolicy,
} from "./restricted-administrator-policy";

export type AdministratorOperationChallengeBinding = Readonly<{
  challenge: string;
  nonce: string;
  operationFingerprint: string;
  contextFingerprint: string;
  credentialId: string;
  credentialAnchorVersion: number;
  policyVersion: number;
}>;

/**
 * Non-executable cryptographic challenge binding.
 *
 * The supplied anchor and evidence must originate from trusted
 * internal composition. This function does not establish their
 * provenance or present freshness.
 *
 * The nonce is challenge material, not an authorization secret.
 * Durable challenge ownership, expiry, signature verification,
 * explicit confirmation and replay protection remain mandatory.
 */
export function deriveAdministratorOperationChallenge(
  suppliedOperation: unknown,
  suppliedAdministrator: ExecutionEvidenceCandidate,
  suppliedAnchor: AdministratorCredentialAnchor | null,
  suppliedCredential: AdministratorCredentialObservation | null,
  nonce: string,
): AdministratorOperationChallengeBinding {
  if (
    typeof nonce !== "string"
    || nonce.length !== 64
    || !/^[a-f0-9]{64}$/.test(nonce)
  ) {
    throw new Error("INVALID_OPERATION_CHALLENGE_NONCE");
  }

  const administrator = structuredClone(suppliedAdministrator);
  const anchor = structuredClone(suppliedAnchor);
  const credential = structuredClone(suppliedCredential);

  const binding = deriveAdministratorContextBinding(
    suppliedOperation,
    administrator,
  );

  if (
    !anchor
    || !credential
    || !matchesAdministratorCredentialAnchor(
      administrator,
      anchor,
      credential,
    )
  ) {
    throw new Error("INDEPENDENT_CREDENTIAL_MISMATCH");
  }

  const policyVersion =
    restrictedAdministratorOperationProofPolicy.policyVersion;

  const canonical = JSON.stringify([
    "nrdc-administrator-operation-challenge-v1",
    policyVersion,
    nonce,
    binding.operationFingerprint,
    binding.contextFingerprint,
    anchor.tenantId,
    anchor.identityId,
    anchor.memberId,
    anchor.membershipId,
    anchor.credentialId,
    anchor.publicKeySha256,
    anchor.version,
  ]);

  return Object.freeze({
    challenge: createHash("sha256")
      .update(canonical, "utf8")
      .digest("base64url"),
    nonce,
    operationFingerprint: binding.operationFingerprint,
    contextFingerprint: binding.contextFingerprint,
    credentialId: anchor.credentialId,
    credentialAnchorVersion: anchor.version,
    policyVersion,
  });
}

/**
 * Generates a fresh random nonce internally.
 *
 * Not a public endpoint or an authorization issuer.
 * The returned binding must be retained by an independently
 * protected challenge owner before any authentication ceremony.
 */
export function createAdministratorOperationChallenge(
  operation: unknown,
  administrator: ExecutionEvidenceCandidate,
  anchor: AdministratorCredentialAnchor | null,
  credential: AdministratorCredentialObservation | null,
): AdministratorOperationChallengeBinding {
  return deriveAdministratorOperationChallenge(
    operation,
    administrator,
    anchor,
    credential,
    randomBytes(32).toString("hex"),
  );
}