import type { CanonicalEditorBuild, EditorOwner } from "../domain/editor.ts";
import type {
  EditorRepository, EditorRepositoryAccess, EditorRepositoryResult,
  EditorSaveInput, EditorSaveResult,
} from "./repository.ts";

/** Resource owner and acting identity, never an authorization credential. */
export type EditorSaveScope = Readonly<{
  tenantId: string;
  buildId: string;
  owner: EditorOwner;
  actor: EditorOwner;
}>;

export type EditorTransportFailure = Readonly<{
  ok: false;
  code: "NOT_SUBMITTED" | "RESPONSE_UNCERTAIN" | "TRANSIENT_FAILURE";
}>;
export type EditorGatewaySaveResult = EditorSaveResult | EditorTransportFailure;
export type EditorGatewayReadResult = EditorRepositoryResult<CanonicalEditorBuild> | EditorTransportFailure;

export interface EditorSaveGateway {
  save(scope: EditorSaveScope, expectedVersion: number, input: EditorSaveInput): Promise<EditorGatewaySaveResult>;
  current(scope: EditorSaveScope): Promise<EditorGatewayReadResult>;
}

const ownerIdentity = (owner: EditorOwner) => owner.kind === "GUEST"
  ? [owner.kind, owner.guestId]
  : owner.kind === "CUSTOMER" ? [owner.kind, owner.customerId]
    : [owner.kind, owner.operatorId, owner.actingForCustomerId ?? null];
export const sameEditorOwner = (a: EditorOwner, b: EditorOwner): boolean =>
  JSON.stringify(ownerIdentity(a)) === JSON.stringify(ownerIdentity(b));
export const editorScopeKey = (scope: EditorSaveScope): string => JSON.stringify([
  scope.tenantId, scope.buildId, ownerIdentity(scope.owner), ownerIdentity(scope.actor),
]);

/** This adapter has no Prisma dependency. Resolve current access on EVERY call. */
export class RepositoryEditorSaveGateway implements EditorSaveGateway {
  constructor(
    private readonly repository: Pick<EditorRepository, "get" | "saveRevision">,
    private readonly resolveAccess: (scope: EditorSaveScope) => Promise<EditorRepositoryAccess | null>,
  ) {}

  private async authorized(scope: EditorSaveScope) {
    const access = await this.resolveAccess(scope);
    if (!access || access.tenantId !== scope.tenantId || !sameEditorOwner(access.actor, scope.actor)) {
      return { ok: false, code: "FORBIDDEN", buildId: scope.buildId } as const;
    }
    const current = await this.repository.get(access, scope.buildId);
    if (!current.ok) return current;
    if (current.value.tenantId !== scope.tenantId || current.value.buildId !== scope.buildId
      || !sameEditorOwner(current.value.owner, scope.owner)) {
      return { ok: false, code: "FORBIDDEN", buildId: scope.buildId } as const;
    }
    return { ok: true, access, value: current.value } as const;
  }

  async save(scope: EditorSaveScope, expectedVersion: number, input: EditorSaveInput): Promise<EditorGatewaySaveResult> {
    try {
      const authorized = await this.authorized(scope);
      if (!authorized.ok) return authorized;
      if (!sameEditorOwner(input.createdBy, scope.actor)) {
        return { ok: false, code: "FORBIDDEN", buildId: scope.buildId };
      }
      return await this.repository.saveRevision(authorized.access, scope.buildId, expectedVersion, input);
    } catch {
      // An unclassified exception cannot prove that a commit did not happen.
      return { ok: false, code: "RESPONSE_UNCERTAIN" };
    }
  }

  async current(scope: EditorSaveScope): Promise<EditorGatewayReadResult> {
    try {
      const authorized = await this.authorized(scope);
      return authorized.ok ? { ok: true, value: authorized.value } : authorized;
    } catch {
      return { ok: false, code: "TRANSIENT_FAILURE" };
    }
  }
}
