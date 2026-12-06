import { isDeepStrictEqual } from "node:util";
import { deriveCatalogMappingScopeKey } from "./mapping-scope-identity";
import type {
  CatalogMappingPersistenceKind,
  CatalogMappingPersistenceSnapshot,
  PrismaCatalogMappingAuthorityRepository,
} from "../foundation/prisma-catalog-mapping-authority-repository";

export type CanonicalMappingReadResult =
  | Readonly<{
      status: "CANDIDATE";
      candidate: CatalogMappingPersistenceSnapshot;
    }>
  | Readonly<{
      status:
        | "NOT_FOUND"
        | "INVALID"
        | "UNAVAILABLE"
        | "INACTIVE"
        | "CONFLICTING";
    }>;

type Reader = Pick<
  PrismaCatalogMappingAuthorityRepository,
  "readScope"
>;

export class CanonicalMappingReader {
  constructor(private readonly repository: Reader) {}

  async read(
    tenantId: string,
    kind: CatalogMappingPersistenceKind,
    scope: unknown,
  ): Promise<CanonicalMappingReadResult> {
    let scopeKey: string;

    try {
      scopeKey = deriveCatalogMappingScopeKey(
        tenantId, kind, scope,
      );
    } catch {
      return { status: "INVALID" };
    }

    try {
      const result = await this.repository.readScope(
        tenantId, kind, scopeKey, scope,
      );

      if (result.status !== "FOUND") {
        return { status: result.status };
      }

      const records = result.records;

      if (records.length === 0) {
        return { status: "INVALID" };
      }

      const byId = new Map<
        string, CatalogMappingPersistenceSnapshot
      >();

      for (const record of records) {
        const { mapping, governingEvent } = record;

        if (mapping.tenantId !== tenantId
          || mapping.kind !== kind
          || mapping.scopeKey !== scopeKey
          || !isDeepStrictEqual(mapping.scope, scope)
          || byId.has(mapping.id)
          || governingEvent.tenantId !== tenantId
          || governingEvent.mappingId !== mapping.id
          || governingEvent.kind !== kind
          || governingEvent.resultingVersion !== mapping.version
          || governingEvent.resultingState !== mapping.state
          || governingEvent.createdAt.getTime()
            !== mapping.updatedAt.getTime()) {
          return { status: "INVALID" };
        }

        byId.set(mapping.id, record);
      }

      const active = records.filter(
        ({ mapping }) => mapping.state === "ACTIVE",
      );

      if (active.length > 1) {
        return { status: "CONFLICTING" };
      }

      if (active.length === 0) {
        return { status: "INACTIVE" };
      }

      const candidate = active[0];

      if (!["ESTABLISH", "REACTIVATE"].includes(
        candidate.governingEvent.action,
      )) {
        return { status: "INVALID" };
      }

      const incoming = new Map<string, number>();

      for (const record of records) {
        if (record === candidate) continue;

        // Unrelated inactive records cannot silently be
        // discarded to manufacture a current candidate.
        if (record.mapping.state !== "SUPERSEDED"
          || record.governingEvent.action !== "SUPERSEDE") {
          return { status: "CONFLICTING" };
        }

        const replacementId =
          record.governingEvent.replacementId;

        if (!replacementId || !byId.has(replacementId)) {
          return { status: "INVALID" };
        }

        const count = (incoming.get(replacementId) ?? 0) + 1;
        incoming.set(replacementId, count);

        if (count > 1) {
          return { status: "CONFLICTING" };
        }
      }

      // Every historical record must lead to the same
      // active candidate through explicit replacement links.
      for (const record of records) {
        const visited = new Set<string>();
        let current = record;

        while (current !== candidate) {
          if (visited.has(current.mapping.id)) {
            return { status: "INVALID" };
          }

          visited.add(current.mapping.id);

          const replacementId =
            current.governingEvent.replacementId;

          const next = replacementId
            ? byId.get(replacementId)
            : undefined;

          if (!next) return { status: "INVALID" };

          current = next;
        }
      }

      // Candidate status is not approval or authorization.
      return Object.freeze({
        status: "CANDIDATE",
        candidate,
      });
    } catch {
      return { status: "UNAVAILABLE" };
    }
  }
}