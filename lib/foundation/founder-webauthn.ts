import { createHash } from "node:crypto";
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";

const origin = "https://www.fafonationhq.com";
const rpID = "www.fafonationhq.com";

type RegistrationResponse =
  Parameters<typeof verifyRegistrationResponse>[0]["response"];
type AuthenticationResponse =
  Parameters<typeof verifyAuthenticationResponse>[0]["response"];
type Credential =
  Parameters<typeof verifyAuthenticationResponse>[0]["credential"];

export async function founderEnrollmentOptions(
  canonicalIdentity: string,
  existingCredentials: readonly string[] = [],
) {
  return generateRegistrationOptions({
    rpName: "FAFO Nation",
    rpID,
    userName: "FAFO Nation Founder",
    userID: createHash("sha256")
      .update("nrdc-founder-webauthn-v1\0")
      .update(canonicalIdentity).digest(),
    attestationType: "none",
    timeout: 120000,
    excludeCredentials: existingCredentials.map(id => ({ id })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
    },
  });
}

export async function verifyFounderEnrollment(
  response: RegistrationResponse,
  challenge: string,
) {
  if (!challenge) throw new Error("CHALLENGE_REQUIRED");
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!result.verified || !result.registrationInfo) {
    throw new Error("ENROLLMENT_DENIED");
  }
  return result.registrationInfo.credential;
}

export async function founderAuthenticationOptions(
  credentialIds: readonly string[],
) {
  if (!credentialIds.length) {
    throw new Error("ENROLLMENT_REQUIRED");
  }
  return generateAuthenticationOptions({
    rpID,
    timeout: 120000,
    userVerification: "required",
    allowCredentials: credentialIds.map(id => ({ id })),
  });
}

export async function verifyFounderAuthentication(
  response: AuthenticationResponse,
  challenge: string,
  credential: Credential,
) {
  if (!challenge || response.id !== credential.id) {
    throw new Error("AUTHENTICATION_DENIED");
  }
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential,
    requireUserVerification: true,
  });
  if (!result.verified) throw new Error("AUTHENTICATION_DENIED");
  return result.authenticationInfo.newCounter;
}
