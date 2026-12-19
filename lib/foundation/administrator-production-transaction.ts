import type { Prisma, PrismaClient } from "@prisma/client";

import {
  administratorProductionBinding,
  type AdministratorProductionRole,
} from "./administrator-production-binding";

import {
  requireProductionAdministratorTransaction,
} from "./privileged-administrator-composition";

type TransactionClient = Pick<PrismaClient, "$transaction">;

const roles = ["reader", "issuer", "administrator"] as const;

/**
 * Internal composition candidate.
 *
 * A guarded transaction is not itself operation authorization.
 * Callers must retain the existing trusted authentication,
 * proof, freshness, execution and reconciliation contracts.
 *
 * No caller-provided activation flag is accepted.
 */
export async function runProductionAdministratorTransaction<T>(
  client: TransactionClient,
  role: AdministratorProductionRole,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (
    String(administratorProductionBinding.activation) !== "ENABLED"
    || !roles.includes(role)
  ) {
    throw new Error("PRODUCTION_ADMINISTRATOR_UNAVAILABLE");
  }

  try {
    return await client.$transaction(
      async transaction => {
        await requireProductionAdministratorTransaction(
          transaction,
          role,
        );

        return await operation(transaction);
      },
      {
        isolationLevel: "Serializable",
        maxWait: 1000,
        timeout: 5000,
      },
    );
  } catch {
    // A rejected transaction promise is not evidence of rollback.
    // Never retry or claim that a durable mutation did not occur.
    throw new Error("PROTECTED_TRANSACTION_UNCONFIRMED");
  }
}
