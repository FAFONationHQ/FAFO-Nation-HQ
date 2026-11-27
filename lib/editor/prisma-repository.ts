import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import {
  EditorDomainError,
  editorStateFingerprint,
  restoreEditorBuild,
  restoreEditorRevision,
  reviseEditorBuild,
  type CanonicalEditorBuild,
  type EditorBuildState,
  type EditorOwner,
  type EditorRevision,
} from "../domain/editor.ts";
import type {
  EditorRepository,
  EditorRepositoryAccess,
  EditorRepositoryFailure,
  EditorRepositoryResult,
  EditorSaveInput,
  EditorSaveResult,
} from "./repository.ts";

type Client = PrismaClient | Prisma.TransactionClient;
type BuildRow = Readonly<{
  tenantId: string;
  id: string;
  ownerKind: string;
  ownerRef: string;
  actingForCustomerRef: string | null;
  state: string;
  version: number;
  currentRevisionId: string;
  createdAt: Date;
  updatedAt: Date;
}>;
type RevisionRow = Readonly<{
  tenantId: string;
  id: string;
  buildId: string;
  sequence: number;
  parentRevisionId: string | null;
  createdBy: Prisma.JsonValue;
  stateFingerprint: string;
  canonicalState: Prisma.JsonValue;
  createdAt: Date;
}>;

const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

const failure = (
  code: EditorRepositoryFailure["code"],
  buildId: string,
  versions?: { expectedVersion?: number; actualVersion?: number },
): EditorRepositoryFailure => Object.freeze({ ok: false, code, buildId, ...versions });

const ownerParts = (owner: EditorOwner) => owner.kind === "GUEST"
  ? { ownerKind: owner.kind, ownerRef: owner.guestId, actingForCustomerRef: null }
  : owner.kind === "CUSTOMER"
    ? { ownerKind: owner.kind, ownerRef: owner.customerId, actingForCustomerRef: null }
    : {
        ownerKind: owner.kind,
        ownerRef: owner.operatorId,
        actingForCustomerRef: owner.actingForCustomerId ?? null,
      };

const rowOwner = (row: BuildRow): EditorOwner => {
  if (row.ownerKind === "GUEST") return { kind: "GUEST", guestId: row.ownerRef };
  if (row.ownerKind === "CUSTOMER") return { kind: "CUSTOMER", customerId: row.ownerRef };
  if (row.ownerKind === "OPERATOR") {
    return {
      kind: "OPERATOR",
      operatorId: row.ownerRef,
      actingForCustomerId: row.actingForCustomerRef ?? undefined,
    };
  }
  throw new EditorDomainError("INVALID_BINDING");
};

const sameOwner = (left: EditorOwner, right: EditorOwner): boolean => {
  if (left.kind !== right.kind) return false;
  if (left.kind === "GUEST" && right.kind === "GUEST") return left.guestId === right.guestId;
  if (left.kind === "CUSTOMER" && right.kind === "CUSTOMER") return left.customerId === right.customerId;
  return left.kind === "OPERATOR"
    && right.kind === "OPERATOR"
    && left.operatorId === right.operatorId
    && left.actingForCustomerId === right.actingForCustomerId;
};

const mayAccess = (access: EditorRepositoryAccess, owner: EditorOwner): boolean => {
  if (access.actor.kind === "OPERATOR") {
    return access.authorization?.subjectId === access.actor.operatorId
      && authorize(access.authorization, "custom-shop.operate").allowed;
  }
  return sameOwner(access.actor, owner);
};

const revisionFromRow = (row: RevisionRow): EditorRevision => restoreEditorRevision({
  revisionId: row.id,
  buildId: row.buildId,
  sequence: row.sequence,
  parentRevisionId: row.parentRevisionId ?? undefined,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.createdBy as EditorOwner,
  stateFingerprint: row.stateFingerprint,
  state: row.canonicalState as unknown as EditorRevision["state"],
});

async function loadBuild(
  client: Client,
  access: EditorRepositoryAccess,
  buildId: string,
): Promise<EditorRepositoryResult<CanonicalEditorBuild>> {
  const row = await client.editorBuild.findUnique({
    where: { tenantId_id: { tenantId: access.tenantId, id: buildId } },
  });
  if (!row) return failure("NOT_FOUND", buildId);
  let owner: EditorOwner;
  try {
    owner = rowOwner(row);
  } catch (error) {
    if (error instanceof EditorDomainError) return failure("INVALID_STATE", buildId);
    throw error;
  }
  if (!mayAccess(access, owner)) return failure("FORBIDDEN", buildId);
  const revisionRow = await client.editorRevision.findUnique({
    where: { tenantId_id: { tenantId: access.tenantId, id: row.currentRevisionId } },
  });
  if (!revisionRow || revisionRow.buildId !== buildId) return failure("INVALID_STATE", buildId);
  try {
    return Object.freeze({
      ok: true,
      value: restoreEditorBuild({
        buildId: row.id,
        tenantId: row.tenantId,
        owner,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        version: row.version,
        state: row.state as EditorBuildState,
        currentRevision: revisionFromRow(revisionRow),
      }),
    });
  } catch (error) {
    if (error instanceof EditorDomainError) return failure("INVALID_STATE", buildId);
    throw error;
  }
}

const revisionData = (tenantId: string, revision: EditorRevision) => ({
  tenantId,
  id: revision.revisionId,
  buildId: revision.buildId,
  sequence: revision.sequence,
  parentRevisionId: revision.parentRevisionId,
  createdBy: json(revision.createdBy),
  stateFingerprint: revision.stateFingerprint,
  canonicalState: json(revision.state),
  createdAt: new Date(revision.createdAt),
});

export class PrismaEditorRepository implements EditorRepository {
  constructor(private readonly client: PrismaClient) {}

  async create(
    access: EditorRepositoryAccess,
    build: CanonicalEditorBuild,
  ): Promise<EditorRepositoryResult<CanonicalEditorBuild>> {
    let canonical: CanonicalEditorBuild;
    try {
      canonical = restoreEditorBuild(build);
    } catch (error) {
      if (error instanceof EditorDomainError) return failure("INVALID_STATE", build.buildId);
      throw error;
    }
    if (access.tenantId !== canonical.tenantId || !mayAccess(access, canonical.owner)) {
      return failure("FORBIDDEN", build.buildId);
    }
    const owner = ownerParts(canonical.owner);
    try {
      await this.client.$transaction(async (tx) => {
        await tx.editorBuild.create({
          data: {
            tenantId: canonical.tenantId,
            id: canonical.buildId,
            ...owner,
            state: canonical.state,
            version: canonical.version,
            currentRevisionId: canonical.currentRevision.revisionId,
            createdAt: new Date(canonical.createdAt),
            updatedAt: new Date(canonical.updatedAt),
          },
        });
        await tx.editorRevision.create({
          data: revisionData(canonical.tenantId, canonical.currentRevision),
        });
      });
      return Object.freeze({ ok: true, value: canonical });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const current = await this.client.editorBuild.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: build.buildId } },
      });
      return failure("STALE_VERSION", build.buildId, {
        expectedVersion: 0,
        actualVersion: current?.version,
      });
    }
  }

  get(access: EditorRepositoryAccess, buildId: string) {
    return loadBuild(this.client, access, buildId);
  }

  resume(access: EditorRepositoryAccess, buildId: string) {
    return this.get(access, buildId);
  }

  async getRevision(
    access: EditorRepositoryAccess,
    buildId: string,
    revisionId: string,
  ): Promise<EditorRepositoryResult<EditorRevision>> {
    const build = await loadBuild(this.client, access, buildId);
    if (!build.ok) return build;
    const row = await this.client.editorRevision.findUnique({
      where: { tenantId_id: { tenantId: access.tenantId, id: revisionId } },
    });
    if (!row || row.buildId !== buildId) return failure("NOT_FOUND", buildId);
    try {
      return Object.freeze({ ok: true, value: revisionFromRow(row) });
    } catch (error) {
      if (error instanceof EditorDomainError) return failure("INVALID_STATE", buildId);
      throw error;
    }
  }

  async listRevisions(
    access: EditorRepositoryAccess,
    buildId: string,
  ): Promise<EditorRepositoryResult<readonly EditorRevision[]>> {
    const build = await loadBuild(this.client, access, buildId);
    if (!build.ok) return build;
    const rows = await this.client.editorRevision.findMany({
      where: { tenantId: access.tenantId, buildId },
      orderBy: { sequence: "asc" },
    });
    try {
      return Object.freeze({
        ok: true,
        value: Object.freeze(rows.map(revisionFromRow)),
      });
    } catch (error) {
      if (error instanceof EditorDomainError) return failure("INVALID_STATE", buildId);
      throw error;
    }
  }

  async saveRevision(
    access: EditorRepositoryAccess,
    buildId: string,
    expectedVersion: number,
    input: EditorSaveInput,
  ): Promise<EditorSaveResult> {
    // Authorize before validation, operation lookup, or historical result exposure.
    const authorized = await loadBuild(this.client, access, buildId);
    if (!authorized.ok) return authorized;
    if (
      !Number.isSafeInteger(expectedVersion)
      || expectedVersion < 1
      || typeof input.operationId !== "string"
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.operationId)
      || !sameOwner(access.actor, input.createdBy)
    ) return failure("INVALID_STATE", buildId, { expectedVersion });

    // Bind all result-affecting inputs, using the existing canonical fingerprint.
    const requestFingerprint = createHash("sha256").update(JSON.stringify([
      "editor-save-v1", access.tenantId, buildId, expectedVersion,
      editorStateFingerprint(input.state), input.createdAt,
      ownerParts(input.createdBy), input.nextState ?? "EDITING",
    ])).digest("hex");

    const replay = async (
      client: Client,
      current: CanonicalEditorBuild,
    ): Promise<EditorSaveResult | undefined> => {
      const row = await client.editorRevision.findUnique({
        where: { tenantId_buildId_saveOperationId: {
          tenantId: access.tenantId, buildId, saveOperationId: input.operationId,
        } },
      });
      if (!row) return undefined;
      if (row.sequence - 1 !== expectedVersion
        || row.saveRequestFingerprint !== requestFingerprint
        // The canonical fingerprint is non-cryptographic. Compare content too.
        || !isDeepStrictEqual(row.canonicalState, json(input.state))) {
        return failure("IDEMPOTENCY_CONFLICT", buildId, { expectedVersion });
      }
      try {
        return Object.freeze({
          ok: true,
          replayed: true,
          value: restoreEditorBuild({
            ...current,
            version: row.sequence,
            state: input.nextState ?? "EDITING",
            updatedAt: input.createdAt,
            currentRevision: { ...revisionFromRow(row), createdAt: input.createdAt },
          }),
        });
      } catch (error) {
        if (error instanceof EditorDomainError) return failure("INVALID_STATE", buildId);
        throw error;
      }
    };

    try {
      const result = await this.client.$transaction(async (tx): Promise<EditorSaveResult> => {
        const loaded = await loadBuild(tx, access, buildId);
        if (!loaded.ok) return loaded;
        const existing = await replay(tx, loaded.value);
        if (existing) return existing;
        if (loaded.value.version !== expectedVersion) {
          return failure("STALE_VERSION", buildId, {
            expectedVersion, actualVersion: loaded.value.version,
          });
        }
        let next: CanonicalEditorBuild;
        try {
          next = reviseEditorBuild(loaded.value, input);
        } catch (error) {
          if (error instanceof EditorDomainError) {
            return failure("INVALID_STATE", buildId, {
              expectedVersion, actualVersion: loaded.value.version,
            });
          }
          throw error;
        }
        const changed = await tx.editorBuild.updateMany({
          where: { tenantId: access.tenantId, id: buildId, version: expectedVersion },
          data: {
            state: next.state,
            version: next.version,
            currentRevisionId: next.currentRevision.revisionId,
            updatedAt: new Date(next.updatedAt),
          },
        });
        if (changed.count !== 1) {
          return failure("STALE_VERSION", buildId, { expectedVersion });
        }
        await tx.editorRevision.create({
          data: {
            ...revisionData(access.tenantId, next.currentRevision),
            saveOperationId: input.operationId,
            saveRequestFingerprint: requestFingerprint,
          },
        });
        return Object.freeze({ ok: true, value: next, replayed: false });
      });
      if (result.ok || result.code !== "STALE_VERSION") return result;
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
    }

    // Resolve a committed winner outside any failed/aborted transaction.
    // Reauthorize rather than treating operation knowledge as access authority.
    const current = await loadBuild(this.client, access, buildId);
    if (!current.ok) return current;
    return await replay(this.client, current.value) ?? failure("STALE_VERSION", buildId, {
      expectedVersion, actualVersion: current.value.version,
    });
  }
}
