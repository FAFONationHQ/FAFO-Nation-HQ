import type { PrismaClient } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { authorityEvidenceIdentifierIsValid } from "../domain/authority-evidence";

export type CatalogMappingPersistenceKind =
  | "EDITOR_PRODUCT_BINDING"
  | "STATIC_PRESENTATION";

type MappingRow = Awaited<
  ReturnType<PrismaClient["catalogMappingAuthority"]["findMany"]>
>[number];

type EventRow = Awaited<
  ReturnType<PrismaClient["catalogMappingAuthorityEvent"]["findMany"]>
>[number];

export type CatalogMappingPersistenceSnapshot = Readonly<{
  mapping: Readonly<MappingRow>;
  governingEvent: Readonly<EventRow>;
}>;

export type CatalogMappingPersistenceReadResult =
  | Readonly<{
      status: "FOUND";
      records: readonly CatalogMappingPersistenceSnapshot[];
    }>
  | Readonly<{
      status: "NOT_FOUND" | "INVALID" | "UNAVAILABLE";
      records: readonly [];
    }>;

const empty = Object.freeze([]) as readonly [];

function failure(
  status: "NOT_FOUND" | "INVALID" | "UNAVAILABLE",
): CatalogMappingPersistenceReadResult {
  return Object.freeze({ status, records: empty });
}

function exactEvent(mapping: MappingRow, event: EventRow): boolean {
  return event.tenantId === mapping.tenantId
    && event.mappingId === mapping.id
    && event.kind === mapping.kind
    && event.resultingVersion === mapping.version
    && event.resultingState === mapping.state
    && event.createdAt.getTime() === mapping.updatedAt.getTime();
}

export class PrismaCatalogMappingAuthorityRepository {
  constructor(private readonly client: PrismaClient) {}

  async readScope(
    tenantId: string,
    kind: CatalogMappingPersistenceKind,
    scopeKey: string,
    scope: unknown,
  ): Promise<CatalogMappingPersistenceReadResult> {
    if (!authorityEvidenceIdentifierIsValid(tenantId)
      || !authorityEvidenceIdentifierIsValid(scopeKey)
      || (kind !== "EDITOR_PRODUCT_BINDING"
        && kind !== "STATIC_PRESENTATION")
      || !scope
      || typeof scope !== "object"
      || Array.isArray(scope)) {
      return failure("INVALID");
    }

    try {
      return await this.client.$transaction(async (tx) => {
        const rows = await tx.catalogMappingAuthority.findMany({
          where: { tenantId, kind, scopeKey },
          orderBy: { id: "asc" },
        });

        if (rows.length === 0) return failure("NOT_FOUND");

        const records: CatalogMappingPersistenceSnapshot[] = [];

        for (const mapping of rows) {
          if (mapping.tenantId !== tenantId
            || mapping.kind !== kind
            || mapping.scopeKey !== scopeKey
            || !isDeepStrictEqual(mapping.scope, scope)
            || !Number.isSafeInteger(mapping.version)
            || mapping.version < 0
            || !["ACTIVE", "INVALIDATED", "SUPERSEDED", "WITHDRAWN"]
              .includes(mapping.state)) {
            return failure("INVALID");
          }

          const events = await tx.catalogMappingAuthorityEvent.findMany({
            where: {
              tenantId,
              mappingId: mapping.id,
              kind,
              resultingVersion: mapping.version,
            },
          });

          if (events.length !== 1
            || !exactEvent(mapping, events[0])) {
            return failure("INVALID");
          }

          records.push(Object.freeze({
            mapping: Object.freeze(mapping),
            governingEvent: Object.freeze(events[0]),
          }));
        }

        return Object.freeze({
          status: "FOUND" as const,
          records: Object.freeze(records),
        });
      }, { isolationLevel: "RepeatableRead" });
    } catch {
      return failure("UNAVAILABLE");
    }
  }
}