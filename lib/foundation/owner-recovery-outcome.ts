/**
 * Pure recovery outcome policy.
 *
 * This module does not authenticate evidence, authorize recovery,
 * access persistence, execute mutations or establish authority.
 * A trusted transaction owner must independently establish facts
 * before supplying them to this classifier.
 */

export type RecoveryOutcomeStatus =
  | "REJECTED"
  | "ROLLED_BACK"
  | "COMMITTED"
  | "TRANSACTION_UNCONFIRMED"
  | "COMMITTED_DEADLINE_UNCONFIRMED";

export type RecoveryOutcomeFacts = Readonly<{
  mutationAttempted: boolean;
  rejectionEstablished: boolean;
  rollbackEstablished: boolean;
  durableCommitEstablished: boolean;
  reciprocalEvidenceEstablished: boolean;
  deadlineEstablished: boolean;
}>;

export type RecoveryOutcome = Readonly<{
  status: RecoveryOutcomeStatus;
  reconciliationRequired: boolean;
  automaticRetryAllowed: false;
  authorityConferred: false;
  freshAuthorizationRequired: true;
}>;

function outcome(
  status: RecoveryOutcomeStatus,
  reconciliationRequired: boolean,
): RecoveryOutcome {
  return Object.freeze({
    status,
    reconciliationRequired,
    automaticRetryAllowed: false,
    authorityConferred: false,
    freshAuthorizationRequired: true,
  });
}

export function classifyOwnerRecoveryOutcome(
  supplied: RecoveryOutcomeFacts,
): RecoveryOutcome {
  const uncertain = () =>
    outcome("TRANSACTION_UNCONFIRMED", true);

  if (!supplied || typeof supplied !== "object") {
    return uncertain();
  }

  const facts = {
    mutationAttempted: supplied.mutationAttempted,
    rejectionEstablished: supplied.rejectionEstablished,
    rollbackEstablished: supplied.rollbackEstablished,
    durableCommitEstablished: supplied.durableCommitEstablished,
    reciprocalEvidenceEstablished: supplied.reciprocalEvidenceEstablished,
    deadlineEstablished: supplied.deadlineEstablished,
  };

  if (Object.values(facts).some(value => typeof value !== "boolean")) {
    return uncertain();
  }

  const {
    mutationAttempted,
    rejectionEstablished,
    rollbackEstablished,
    durableCommitEstablished,
    reciprocalEvidenceEstablished,
    deadlineEstablished,
  } = facts;

  // Contradictory or incomplete observations never establish success.
  if (
    (rejectionEstablished && mutationAttempted) ||
    (rollbackEstablished && !mutationAttempted) ||
    (durableCommitEstablished && !mutationAttempted) ||
    (durableCommitEstablished && rollbackEstablished) ||
    (durableCommitEstablished && rejectionEstablished) ||
    (reciprocalEvidenceEstablished && !durableCommitEstablished) ||
    (deadlineEstablished && !durableCommitEstablished)
  ) {
    return uncertain();
  }

  if (durableCommitEstablished) {
    if (!reciprocalEvidenceEstablished) return uncertain();

    return deadlineEstablished
      ? outcome("COMMITTED", false)
      : outcome("COMMITTED_DEADLINE_UNCONFIRMED", true);
  }

  if (rollbackEstablished) {
    return outcome("ROLLED_BACK", false);
  }

  if (rejectionEstablished && !mutationAttempted) {
    return outcome("REJECTED", false);
  }

  // Missing acknowledgement or missing rows are not rollback proof.
  return uncertain();
}
