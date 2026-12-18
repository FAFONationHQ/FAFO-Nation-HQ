import {
  verifyOwnerRecoverySignature,
} from "./owner-recovery-authorization";

import {
  prepareRecoveryPermissionPlan,
} from "./owner-recovery-permission-plan";

import type {
  RecoveryPermissionPreparation,
  RecoveryPermissionPlan,
} from "./owner-recovery-permission-plan";

/**
 * Pure signature-to-preparation binding.
 *
 * The caller must be the trusted recovery transaction owner.
 * Expected authorization, trust material and historical facts
 * must be independently resolved, not supplied by the claimant.
 *
 * This function does not establish live trust, consume authorization,
 * confer execution authority or perform a database mutation.
 */

type SignatureInput =
  Parameters<typeof verifyOwnerRecoverySignature>[0];

export type BoundRecoveryPermissionPreparation = Readonly<{
  status: "SIGNATURE_BOUND_NOT_EXECUTABLE";
  authorizationId: string;
  incidentId: string;
  identityId: string;
  trustKeyId: string;
  expiresAt: number;
  plan: RecoveryPermissionPlan;
}>;

export function bindRecoveryPermissionPreparation(
  signatureInput: SignatureInput,
  preparation: RecoveryPermissionPreparation,
): BoundRecoveryPermissionPreparation {
  const input = structuredClone(signatureInput);
  const facts = structuredClone(preparation);

  const deny = (): never => {
    throw new Error("RECOVERY_PERMISSION_BINDING_DENIED");
  };

  if (!input || !input.expected || !input.authorization || !facts) {
    return deny();
  }

  const expected = input.expected;

  if (
    expected.operation !== "RESTORE_PERMISSION_MANAGE" ||
    expected.replacementFingerprint !== null
  ) {
    return deny();
  }

  const plan = prepareRecoveryPermissionPlan(facts);

  if (
    expected.tenantId !== plan.operation.tenantId ||
    expected.memberId !== plan.operation.memberId ||
    expected.membershipId !== plan.operation.membershipId ||
    expected.targetId !== plan.historicalGrantId
  ) {
    return deny();
  }

  if (verifyOwnerRecoverySignature(input) !== true) {
    return deny();
  }

  return Object.freeze({
    status: "SIGNATURE_BOUND_NOT_EXECUTABLE",
    authorizationId: expected.authorizationId,
    incidentId: expected.incidentId,
    identityId: expected.identityId,
    trustKeyId: expected.trustKeyId,
    expiresAt: input.authorization.expiresAt,
    plan,
  });
}
