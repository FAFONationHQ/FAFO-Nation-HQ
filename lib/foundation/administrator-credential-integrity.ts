import { createHash, timingSafeEqual } from "node:crypto";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import {
  validatePermissionGrantScope,
} from "./tenant-permission-lifecycle";

import {
  restrictedAdministratorOperationProofPolicy,
} from "./restricted-administrator-policy";

type CredentialScope = Readonly<Pick<
  ExecutionEvidenceCandidate,
  "tenantId" | "identityId" | "memberId" | "membershipId"
>>;

export type AdministratorCredentialAnchor = Readonly<
  CredentialScope & {
    credentialId: string;
    publicKeySha256: string;
    version: number;
    revokedAt: string | null;
  }
>;

export type AdministratorCredentialObservation = Readonly<
  CredentialScope & {
    id: string;
    publicKey: Uint8Array;
    revokedAt: string | null;
  }
>;

function validCredentialId(value: unknown): value is string {
  return typeof value === "string"
    && value.length >= 1
    && value.length <= 1024
    && !/[^A-Za-z0-9_-]/.test(value);
}

/**
 * Independent credential anchor comparison only.
 *
 * The anchor must originate from independently protected
 * enrollment and storage. This function does not create
 * an anchor, authenticate its provenance, verify WebAuthn
 * signatures or confer administrative authority.
 *
 * The issuer must verify the exact same credential snapshot
 * and revalidate the current anchor before proof issuance.
 */
export function matchesAdministratorCredentialAnchor(
  expected: CredentialScope,
  anchor: AdministratorCredentialAnchor | null,
  credential: AdministratorCredentialObservation | null,
): boolean {
  try {
    if (!anchor || !credential) return false;

    const scope = validatePermissionGrantScope({
      tenantId: expected.tenantId,
      memberId: expected.memberId,
      membershipId: expected.membershipId,
      permission: "permission.manage",
    });

    if (
      !scope
      || scope.tenantId !== expected.tenantId
      || scope.memberId !== expected.memberId
      || scope.membershipId !== expected.membershipId
      || scope.tenantId !==
        restrictedAdministratorOperationProofPolicy.tenantId
      || !authorityEvidenceIdentifierIsValid(expected.identityId)
      || anchor.revokedAt !== null
      || credential.revokedAt !== null
      || !Number.isSafeInteger(anchor.version)
      || anchor.version < 0
      || Object.is(anchor.version, -0)
      || !validCredentialId(anchor.credentialId)
      || anchor.credentialId !== credential.id
    ) return false;

    const fields = [
      "tenantId",
      "identityId",
      "memberId",
      "membershipId",
    ] as const;

    for (const field of fields) {
      if (
        anchor[field] !== expected[field]
        || credential[field] !== expected[field]
      ) return false;
    }

    if (
      typeof anchor.publicKeySha256 !== "string"
      || anchor.publicKeySha256.length !== 64
      || !/^[a-f0-9]{64}$/.test(anchor.publicKeySha256)
      || !(credential.publicKey instanceof Uint8Array)
      || credential.publicKey.byteLength < 1
      || credential.publicKey.byteLength > 8192
    ) return false;

    const keySnapshot = Buffer.from(credential.publicKey);

    const observedDigest = createHash("sha256")
      .update(keySnapshot)
      .digest();

    return timingSafeEqual(
      observedDigest,
      Buffer.from(anchor.publicKeySha256, "hex"),
    );
  } catch {
    return false;
  }
}