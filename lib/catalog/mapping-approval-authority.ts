import type {
  CatalogMappingPersistenceKind,
} from "../foundation/prisma-catalog-mapping-authority-repository";

export type MappingApprovalQuery = Readonly<{
  tenantId: string;
  kind: CatalogMappingPersistenceKind;
  scopeKey: string;
  mappingId: string;
  mappingVersion: number;
  operationId: string;
  subjectId: string;
  evaluatedAt: string;
}>;

export type MappingApprovalDecision =
  | Readonly<{
      status: "APPROVED";
      authorityId: string;
      authorityVersion: number;
      approvalId: string;
      approvalVersion: number;
      approvedAt: string;
      freshUntil: string;
      binding: MappingApprovalQuery;
    }>
  | Readonly<{
      status: "DENIED" | "UNAVAILABLE";
    }>;

export interface MappingApprovalAuthority {
  evaluate(
    query: MappingApprovalQuery,
  ): Promise<MappingApprovalDecision>;
}

// Absence of a connected trusted authority never grants approval.
export const unavailableMappingApprovalAuthority:
  MappingApprovalAuthority = Object.freeze({
    async evaluate(): Promise<MappingApprovalDecision> {
      return Object.freeze({
        status: "UNAVAILABLE" as const,
      });
    },
  });