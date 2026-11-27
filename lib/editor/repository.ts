import type { AuthorizationSubject } from "../domain/authorization.ts";
import type {
  CanonicalEditorBuild,
  EditorOwner,
  EditorRevision,
  ReviseEditorBuildInput,
} from "../domain/editor.ts";

export type EditorRepositoryAccess = Readonly<{
  tenantId: string;
  actor: EditorOwner;
  authorization?: AuthorizationSubject;
}>;

export type EditorRepositoryFailure = Readonly<{
  ok: false;
  code: "NOT_FOUND" | "FORBIDDEN" | "STALE_VERSION" | "INVALID_STATE" | "IDEMPOTENCY_CONFLICT";
  buildId: string;
  expectedVersion?: number;
  actualVersion?: number;
}>;

export type EditorRepositoryResult<T> =
  | Readonly<{ ok: true; value: T }>
  | EditorRepositoryFailure;

// Reuse this ID for every retry of one immutable save request.
export type EditorSaveInput = ReviseEditorBuildInput & Readonly<{ operationId: string }>;
export type EditorSaveResult =
  | Readonly<{ ok: true; value: CanonicalEditorBuild; replayed: boolean }>
  | EditorRepositoryFailure;

export interface EditorRepository {
  create(access: EditorRepositoryAccess, build: CanonicalEditorBuild): Promise<EditorRepositoryResult<CanonicalEditorBuild>>;
  get(access: EditorRepositoryAccess, buildId: string): Promise<EditorRepositoryResult<CanonicalEditorBuild>>;
  resume(access: EditorRepositoryAccess, buildId: string): Promise<EditorRepositoryResult<CanonicalEditorBuild>>;
  getRevision(access: EditorRepositoryAccess, buildId: string, revisionId: string): Promise<EditorRepositoryResult<EditorRevision>>;
  listRevisions(access: EditorRepositoryAccess, buildId: string): Promise<EditorRepositoryResult<readonly EditorRevision[]>>;
  saveRevision(access: EditorRepositoryAccess, buildId: string, expectedVersion: number, input: EditorSaveInput): Promise<EditorSaveResult>;
}
