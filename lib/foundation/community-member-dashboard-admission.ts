import type { PrismaClient } from "@prisma/client";

export function createCommunityMemberDashboardAdmission(
  prisma?: PrismaClient,
): Readonly<{
  admit(): Promise<"ALLOW" | "LIMIT" | "UNAVAILABLE">;
}> {
  return Object.freeze({
    async admit() {
      try {
        if (!prisma) return "UNAVAILABLE";

        const rows = await prisma.$queryRaw<
          Array<{ decision: unknown }>
        >`
          SELECT
            public.consume_member_dashboard_admission()
            AS decision
        `;

        if (!Array.isArray(rows) || rows.length !== 1) {
          return "UNAVAILABLE";
        }

        const decision = rows[0]?.decision;

        return decision === "ALLOW" || decision === "LIMIT"
          ? decision
          : "UNAVAILABLE";
      } catch {
        return "UNAVAILABLE";
      }
    },
  });
}