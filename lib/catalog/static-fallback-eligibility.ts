import type { CatalogDiscoveryResult } from "./port";
import type { StaticMappingScope } from "./governed-static-mapping";
import type { VersionedFoundationReference } from "../foundation/stable-set";

export type StaticFallbackEligibilityQuery = Readonly<{
  tenantId: string;
  scope: StaticMappingScope;
  canonicalAbsenceReason: string;
  evaluatedAt: string;
}>;

export type StaticFallbackEligibilityResult =
  | Readonly<{
      disposition: "APPROVED";
      policyAuthority: VersionedFoundationReference;
      approvalEvidence: VersionedFoundationReference;
    }>
  | Readonly<{
      disposition: "DENIED" | "UNAVAILABLE";
    }>;

export interface StaticFallbackEligibilityAuthority {
  evaluate(
    query: StaticFallbackEligibilityQuery,
  ): Promise<StaticFallbackEligibilityResult>;
}

export function isCanonicalFallbackCandidate(
  result: CatalogDiscoveryResult,
): boolean {
  return result.disposition === "CANONICAL_ABSENCE"
    && result.matches.length === 0
    && typeof result.reason === "string"
    && result.reason.trim().length > 0;
}

export const unavailableStaticFallbackEligibilityAuthority:
  StaticFallbackEligibilityAuthority = Object.freeze({
    async evaluate() {
      return { disposition: "UNAVAILABLE" as const };
    },
  });