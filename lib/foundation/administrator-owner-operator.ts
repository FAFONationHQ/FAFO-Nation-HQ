import { writeSync } from "node:fs";
import { stderr } from "node:process";
import type { AdministratorPermissionOperation } from "./administrator-permission-operation";

import {
  commissionInitialAdministrator,
} from "./initial-administrator-commissioning";

type ProtectedConfirmation = Readonly<{
  confirm(
    operation: unknown,
    credential: unknown,
    challenge: unknown,
    response: unknown,
  ): Promise<Readonly<{ status: string }>>;
}>;

type Disposition =
  | "COMMITTED"
  | "COMMITTED_DEADLINE_UNCONFIRMED"
  | "TRANSACTION_UNCONFIRMED"
  | "DENIED"
  | "INVALID"
  | "STALE"
  | "UNAVAILABLE";

function classify(status: unknown): Disposition {
  switch (status) {
    case "COMMITTED":
    case "COMMITTED_DEADLINE_UNCONFIRMED":
    case "TRANSACTION_UNCONFIRMED":
    case "DENIED":
    case "INVALID":
    case "STALE":
    case "UNAVAILABLE":
      return status;
    default:
      return "TRANSACTION_UNCONFIRMED";
  }
}

function display(message: string): void {
  if (stderr.isTTY !== true) {
    throw new Error("OWNER_INTERACTIVE_TERMINAL_REQUIRED");
  }

  const bytes = Buffer.from(message + "\n", "utf8");

  if (writeSync(stderr.fd, bytes) !== bytes.length) {
    throw new Error("OWNER_DISPLAY_UNCONFIRMED");
  }
}

export function displayOwnerOperation(operation: AdministratorPermissionOperation) {
  const { tenantId, memberId, membershipId, permission, grantId, operationId, action } = operation;
  display("OWNER RECONCILIATION " + JSON.stringify({
    tenantId, memberId, membershipId, permission, grantId, operationId, action,
  }));
}

export function displayOwnerProof(proofId: string) {
  if (!/^[a-f0-9]{64}$/.test(proofId)) throw new Error("INVALID_PROOF_ID");
  display("OWNER RECONCILIATION proofId=" + proofId);
}

/**
 * Private interactive owner caller.
 * The supplied operation remains subject to its existing security
 * authority. This interface grants no authority of its own.
 * Never expose this through a public request handler.
 */
async function executeOnce(
  operation: () => Promise<Readonly<{ status: string }>>,
) {
  // Establish visibility before permitting the operation to start.
  // A disconnected terminal must never cause an automatic retry.
  display(
    "OWNER OPERATION STARTING. If interrupted, reconcile durable " +
    "evidence independently before any further mutation. " +
    "Retain identifiers. Corrective actions require fresh authorization."
  );

  let status: Disposition;

  try {
    status = classify((await operation()).status);
  } catch {
    status = "TRANSACTION_UNCONFIRMED";
  }

  const ownerActionRequired =
    status === "TRANSACTION_UNCONFIRMED"
    || status === "COMMITTED_DEADLINE_UNCONFIRMED";

  switch (status) {
    case "TRANSACTION_UNCONFIRMED":
      display(
        "OWNER ACTION REQUIRED: TRANSACTION_UNCONFIRMED. " +
        "Commit or rollback is not established. DO NOT RETRY. " +
        "Stop mutations until independent durable reconciliation of grant, proof and audit."
      );
      break;

    case "COMMITTED_DEADLINE_UNCONFIRMED":
      display(
        "OWNER ACTION REQUIRED: COMMITTED_DEADLINE_UNCONFIRMED. " +
        "Commit acknowledged; timeliness unconfirmed. DO NOT RETRY. " +
        "Stop mutations until independent durable reconciliation of grant, proof and audit."
      );
      break;

    case "COMMITTED":
      display("OWNER OPERATION: COMMITTED.");
      break;

    default:
      display(
        "OWNER OPERATION: " + status + ". " +
        "No successful commitment established by this response. " +
        "No automatic retry. Obtain fresh authorization."
      );
  }

  return Object.freeze({ status, ownerActionRequired });
}

export function runOwnerProtectedConfirmation(
  runtime: ProtectedConfirmation,
  operation: unknown,
  credential: unknown,
  challenge: unknown,
  response: unknown,
) {
  return executeOnce(() =>
    runtime.confirm(operation, credential, challenge, response)
  );
}

export function runOwnerInitialCommissioning(
  ...args: Parameters<typeof commissionInitialAdministrator>
) {
  return executeOnce(() =>
    commissionInitialAdministrator(...args)
  );
}
