import type { Prisma } from "@prisma/client";

import {
  administratorProductionBinding as binding,
  type AdministratorProductionRole,
} from "./administrator-production-binding";

import {
  administratorProductionSessionSql,
  assessAdministratorProductionSession,
  type AdministratorSessionAdmission,
} from "./administrator-production-session";

/**
 * Internal production transaction admission candidate.
 *
 * Never accepts caller-supplied session evidence.
 * Never caches a previous admission decision.
 * Never opens a connection or starts a transaction.
 *
 * The trusted composition must supply the actual
 * transaction client and independently enforce
 * operation-specific ACL and authorization checks.
 */

export async function inspectAdministratorProductionTransaction(
  transaction: Prisma.TransactionClient,
  role: AdministratorProductionRole,
): Promise<AdministratorSessionAdmission> {
  try {
    if (!Object.hasOwn(binding.roles, role)) {
      return { admitted: false, reason: "UNKNOWN_ROLE" };
    }

    if (
      !transaction
      || typeof transaction.$queryRawUnsafe !== "function"
      || "$transaction" in transaction
      || "$connect" in transaction
      || "$disconnect" in transaction
    ) {
      return { admitted: false, reason: "INVALID_EVIDENCE" };
    }

    const rows = await transaction.$queryRawUnsafe<unknown>(
      administratorProductionSessionSql,
    );

    return assessAdministratorProductionSession(role, rows);
  } catch {
    // Do not propagate database errors, connection strings,
    // credentials or sensitive diagnostic information.
    return { admitted: false, reason: "INVALID_EVIDENCE" };
  }
}

/**
 * Candidate guard adapter for trusted internal composition.
 *
 * A positive result establishes session admission only.
 * It does not establish permission to execute an operation.
 */
export function createAdministratorProductionTransactionGuard(
  role: AdministratorProductionRole,
): (transaction: Prisma.TransactionClient) => Promise<boolean> {
  return async transaction => {
    const admission =
      await inspectAdministratorProductionTransaction(
        transaction,
        role,
      );

    return admission.admitted === true;
  };
}
