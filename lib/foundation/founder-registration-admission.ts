import type { PrismaClient } from "@prisma/client";

type AdmissionDecision =
  | "ALLOW"
  | "LIMIT"
  | "UNAVAILABLE";

export type FounderRegistrationAdmissionAuthority =
  Readonly<{
    admit(): Promise<AdmissionDecision>;
  }>;

/**
 * Shared PostgreSQL-backed founder-registration admission.
 *
 * No browser-supplied identity, IP address, counter key,
 * threshold or timestamp is accepted.
 *
 * Admission is committed independently of registration.
 * Failed registration attempts therefore consume admission.
 *
 * The database function owns counter serialization and time.
 * No process-local fallback or unlimited fallback exists.
 *
 * Database migration, privileges and live concurrency
 * certification must precede production activation.
 */
export function createFounderRegistrationAdmission(
  prisma?: PrismaClient,
): FounderRegistrationAdmissionAuthority {
  return Object.freeze({
    async admit(): Promise<AdmissionDecision> {
      try {
        if (!prisma) return "UNAVAILABLE";

        const rows = await prisma.$queryRaw<
          Array<{ decision: unknown }>
        >`
          SELECT
            public.consume_founder_registration_admission()
            AS decision
        `;

        if (
          !Array.isArray(rows) ||
          rows.length !== 1
        ) return "UNAVAILABLE";

        const decision = rows[0]?.decision;

        if (
          decision !== "ALLOW" &&
          decision !== "LIMIT"
        ) return "UNAVAILABLE";

        return decision;
      } catch {
        return "UNAVAILABLE";
      }
    },
  });
}