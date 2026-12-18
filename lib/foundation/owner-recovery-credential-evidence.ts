import { createHash } from "node:crypto";

import {
  verifyFounderEnrollment,
} from "./founder-webauthn";

/**
 * Replacement evidence preparation only.
 * Reuses the existing WebAuthn RP, origin and UV verification.
 * No enrollment service, persistence or recovery authority.
 *
 * The trusted recovery transaction owner must independently bind
 * the challenge, incident, owner scope and signed authorization.
 * This module does not establish challenge consumption or freshness.
 */

type RegistrationResponse =
  Parameters<typeof verifyFounderEnrollment>[0];

export type ReplacementCredentialMaterial = Readonly<{
  id: string;
  publicKey: Uint8Array;
  counter: number;
}>;

export type ReplacementCredentialEvidence = Readonly<{
  status: "VERIFIED_MATERIAL_NOT_AUTHORIZED";
  credentialId: string;
  publicKeyBase64url: string;
  publicKeySha256: string;
  counter: number;
  replacementFingerprint: string;
}>;

function deny(): never {
  throw new Error("RECOVERY_CREDENTIAL_EVIDENCE_DENIED");
}

function canonicalCredentialId(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 1024 &&
    /^[A-Za-z0-9_-]+$/.test(value) &&
    Buffer.from(value, "base64url").toString("base64url") === value;
}

function snapshotMaterial(
  material: ReplacementCredentialMaterial,
) {
  if (
    !material ||
    !canonicalCredentialId(material.id) ||
    !(material.publicKey instanceof Uint8Array) ||
    material.publicKey.byteLength < 1 ||
    material.publicKey.byteLength > 8192 ||
    !Number.isInteger(material.counter) ||
    material.counter < 0 ||
    material.counter > 4294967295
  ) {
    return deny();
  }

  return {
    id: material.id,
    publicKey: Buffer.from(material.publicKey),
    counter: material.counter,
  };
}

/**
 * Versioned fingerprint candidate for the signed recovery plan.
 * Binds exact credential ID and verified COSE public-key bytes.
 * Counter is separately verified evidence, not key identity.
 */
export function replacementCredentialFingerprint(
  material: ReplacementCredentialMaterial,
): string {
  const credential = snapshotMaterial(material);

  return createHash("sha256").update(JSON.stringify([
    "nrdc-owner-replacement-credential-v1",
    credential.id,
    credential.publicKey.toString("base64url"),
  ]), "utf8").digest("hex");
}

export async function verifyReplacementCredentialEvidence(
  response: RegistrationResponse,
  expectedChallenge: string,
  historicalCredentialId: string,
  historicalPublicKeySha256: string,
  expectedReplacementFingerprint: string,
): Promise<ReplacementCredentialEvidence> {
  if (
    !canonicalCredentialId(historicalCredentialId) ||
    !/^[a-f0-9]{64}$/.test(historicalPublicKeySha256) ||
    !/^[a-f0-9]{64}$/.test(expectedReplacementFingerprint) ||
    !canonicalCredentialId(expectedChallenge) ||
    Buffer.from(expectedChallenge, "base64url").length < 32
  ) {
    return deny();
  }

  const verified = await verifyFounderEnrollment(
    structuredClone(response),
    expectedChallenge,
  );

  const material = snapshotMaterial(verified);

  const publicKeySha256 = createHash("sha256")
    .update(material.publicKey).digest("hex");

  const fingerprint = replacementCredentialFingerprint(material);

  if (
    material.id === historicalCredentialId ||
    publicKeySha256 === historicalPublicKeySha256 ||
    fingerprint !== expectedReplacementFingerprint
  ) {
    return deny();
  }

  return Object.freeze({
    status: "VERIFIED_MATERIAL_NOT_AUTHORIZED",
    credentialId: material.id,
    publicKeyBase64url: material.publicKey.toString("base64url"),
    publicKeySha256,
    counter: material.counter,
    replacementFingerprint: fingerprint,
  });
}
