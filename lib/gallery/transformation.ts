import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";

import { authorize } from "../domain/authorization.ts";
import type { AssetEvidenceReference } from "../domain/editor-assets.ts";
import type { GalleryAccess } from "./repository.ts";

export type GalleryTransformationRecipeScalar = string | number | boolean | null;
export type GalleryTransformationRecipeValue =
  | GalleryTransformationRecipeScalar
  | readonly GalleryTransformationRecipeValue[]
  | Readonly<{ [key: string]: GalleryTransformationRecipeValue }>;

export type GalleryTransformationRecipe = Readonly<{
  recipeVersion: "gallery-transformation-recipe/v1";
  kind: "CAPABILITY_PIPELINE";
  steps: readonly Readonly<{
    capability: string;
    parameters: Readonly<{ [key: string]: GalleryTransformationRecipeValue }>;
  }>[];
}>;

export type GalleryCanonicalRecipe = Readonly<{
  recipeVersion: GalleryTransformationRecipe["recipeVersion"];
  canonicalJson: string;
  recipeFingerprint: string;
  recipe: GalleryTransformationRecipe;
}>;

export type GalleryTransformationRegistration = Readonly<{
  transformationId: string;
  operationId: string;
  validationId: string;
  recipe: GalleryTransformationRecipe;
  provenance: AssetEvidenceReference;
  createdAt: string;
}>;

export type GalleryTransformationOperation = Readonly<{
  tenantId: string;
  transformationId: string;
  operationId: string;
  requestFingerprint: string;
  validationId: string;
  recipeVersion: GalleryTransformationRecipe["recipeVersion"];
  recipeFingerprint: string;
  canonicalRecipe: GalleryTransformationRecipe;
  state: "REGISTERED";
  version: number;
  provenance: AssetEvidenceReference;
  createdAt: string;
  updatedAt: string;
}>;

export type GalleryTransformationFailureCode =
  | "INVALID_REQUEST"
  | "IDEMPOTENCY_CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "AUTHORITATIVE_INPUT_INVALID"
  | "STALE_STATE"
  | "INVALID_TRANSITION"
  | "PERSISTENCE_FAILURE";

export type GalleryTransformationResult =
  | Readonly<{ ok: true; value: GalleryTransformationOperation; replayed: boolean }>
  | Readonly<{
      ok: false;
      code: GalleryTransformationFailureCode;
      expectedVersion?: number;
      actualVersion?: number;
    }>;

export type GalleryTransformationEngineCapabilities = Readonly<{
  engineKey: string;
  engineVersion: string;
  recipeVersions: readonly GalleryTransformationRecipe["recipeVersion"][];
  capabilities: readonly string[];
}>;

export type GalleryTransformationEngineRequest = Readonly<{
  tenantId: string;
  transformationId: string;
  validationId: string;
  input: Readonly<{ bytes: Uint8Array; checksum: string; byteCount: bigint }>;
  recipe: GalleryCanonicalRecipe;
  engine: GalleryTransformationEngineCapabilities;
  limits: Readonly<{
    maxInputBytes: bigint;
    maxOutputBytes: bigint;
    maxWidth: number;
    maxHeight: number;
    maxPixels: bigint;
    timeoutMs: number;
  }>;
  signal: AbortSignal;
}>;

export type GalleryTransformationEngineResult =
  | Readonly<{
      state: "SUCCEEDED";
      output: Readonly<{
        bytes: Uint8Array;
        checksum: string;
        byteCount: bigint;
        mimeType: "image/png";
        width: number;
        height: number;
      }>;
      evidence: Readonly<{ engineKey: string; engineVersion: string; completedAt: string }>;
    }>
  | Readonly<{ state: "UNSUPPORTED_CAPABILITY"; code: string }>
  | Readonly<{ state: "UNCERTAIN"; code: string }>
  | Readonly<{ state: "FAILED"; code: string }>
  | Readonly<{ state: "CANCELLED"; code: string }>;

export interface GalleryTransformationEngine {
  readonly capabilities: GalleryTransformationEngineCapabilities;
  transform(request: GalleryTransformationEngineRequest): Promise<GalleryTransformationEngineResult>;
}

type JsonObject = { [key: string]: JsonValue };
type JsonValue = GalleryTransformationRecipeScalar | JsonObject | JsonValue[];
type Client = PrismaClient | Prisma.TransactionClient;
type TransformationRow = Awaited<ReturnType<Client["galleryTransformationOperation"]["findFirstOrThrow"]>>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const PARAMETER_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SAFE_STRING = /^[A-Za-z0-9][A-Za-z0-9 ._:#%+,()\/-]{0,255}$/;
const FORBIDDEN_KEY = /(script|shell|command|executable|binary|path|url|uri|credential|secret|token|password|api[_-]?key)/i;
const FORBIDDEN_STRING = /(?:[\r\n`<>;]|\$\(|&&|\|\||:\/\/|(?:^|\/)\.\.(?:\/|$)|(?:^|\\)\.\.(?:\\|$)|^[A-Za-z]:[\\/]|^[/\\]|^(?:file|javascript|data):)/i;
const SHA256 = /^[0-9a-f]{64}$/;

const validId = (value: string): boolean => ID.test(value);
const validDate = (value: string): boolean => Number.isFinite(Date.parse(value));
const validEvidence = (value: AssetEvidenceReference): boolean =>
  validId(value.evidenceReference)
  && validId(value.authorityReference)
  && validDate(value.recordedAt);
const permitted = (access: GalleryAccess): boolean =>
  validId(access.tenantId)
  && validId(access.authorization.subjectId)
  && authorize(access.authorization, "custom-shop.operate").allowed;
const prismaCode = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

class InvalidRecipe extends Error {}

const canonicalValue = (
  value: unknown,
  active: WeakSet<object>,
  depth: number,
): JsonValue => {
  if (depth > 12) throw new InvalidRecipe();
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new InvalidRecipe();
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "string") {
    if (!SAFE_STRING.test(value) || FORBIDDEN_STRING.test(value)
      || (/[\\/]/.test(value) && value !== "gallery-transformation-recipe/v1")) throw new InvalidRecipe();
    return value;
  }
  if (typeof value !== "object") throw new InvalidRecipe();
  if (active.has(value)) throw new InvalidRecipe();
  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > 64) throw new InvalidRecipe();
      if (Object.getOwnPropertySymbols(value).length > 0
        || Object.keys(value).length !== value.length
        || !value.every((_, index) => Object.hasOwn(value, index))) throw new InvalidRecipe();
      return value.map((entry) => canonicalValue(entry, active, depth + 1));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new InvalidRecipe();
    if (Object.getOwnPropertySymbols(value).length > 0) throw new InvalidRecipe();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const entries = Object.entries(descriptors);
    if (entries.length > 64) throw new InvalidRecipe();
    const result: JsonObject = {};
    for (const [key, descriptor] of entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
      if (!descriptor.enumerable || descriptor.get || descriptor.set
        || !PARAMETER_KEY.test(key) || FORBIDDEN_KEY.test(key)) throw new InvalidRecipe();
      result[key] = canonicalValue(descriptor.value, active, depth + 1);
    }
    return result;
  } finally {
    active.delete(value);
  }
};

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
};

export const canonicalizeGalleryTransformationRecipe = (
  recipe: GalleryTransformationRecipe,
): GalleryCanonicalRecipe | undefined => {
  try {
    const canonical = canonicalValue(recipe, new WeakSet(), 0) as JsonObject;
    const canonicalJson = JSON.stringify(canonical);
    if (canonicalJson.length > 16_384) return undefined;
    const snapshot = deepFreeze(JSON.parse(canonicalJson) as GalleryTransformationRecipe);
    if (snapshot.recipeVersion !== "gallery-transformation-recipe/v1"
      || snapshot.kind !== "CAPABILITY_PIPELINE"
      || !Array.isArray(snapshot.steps) || snapshot.steps.length < 1 || snapshot.steps.length > 16
      || Object.keys(snapshot).sort().join(",") !== "kind,recipeVersion,steps") return undefined;
    for (const step of snapshot.steps) {
      if (!step || !validId(step.capability) || FORBIDDEN_KEY.test(step.capability)
        || !step.parameters || Array.isArray(step.parameters)
        || Object.keys(step).sort().join(",") !== "capability,parameters") return undefined;
    }
    return Object.freeze({
      recipeVersion: snapshot.recipeVersion,
      canonicalJson,
      recipeFingerprint: createHash("sha256").update(canonicalJson).digest("hex"),
      recipe: snapshot,
    });
  } catch {
    return undefined;
  }
};

const requestFingerprint = (
  tenantId: string,
  request: GalleryTransformationRegistration,
  recipe: GalleryCanonicalRecipe,
): string => createHash("sha256").update(JSON.stringify({
  tenantId,
  validationId: request.validationId,
  recipeVersion: recipe.recipeVersion,
  recipeFingerprint: recipe.recipeFingerprint,
  provenance: {
    evidenceReference: request.provenance.evidenceReference,
    authorityReference: request.provenance.authorityReference,
    recordedAt: request.provenance.recordedAt,
  },
  createdAt: request.createdAt,
})).digest("hex");

const fromRow = (row: TransformationRow): GalleryTransformationOperation => Object.freeze({
  tenantId: row.tenantId,
  transformationId: row.id,
  operationId: row.operationId,
  requestFingerprint: row.requestFingerprint,
  validationId: row.validationId,
  recipeVersion: row.recipeVersion as GalleryTransformationRecipe["recipeVersion"],
  recipeFingerprint: row.recipeFingerprint,
  canonicalRecipe: deepFreeze(row.canonicalRecipe as unknown as GalleryTransformationRecipe),
  state: row.state as "REGISTERED",
  version: row.version,
  provenance: deepFreeze(row.provenance as unknown as AssetEvidenceReference),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const failed = (
  code: GalleryTransformationFailureCode,
  versions?: Readonly<{ expectedVersion: number; actualVersion: number }>,
): GalleryTransformationResult => Object.freeze({ ok: false, code, ...versions });

export class PrismaGalleryTransformationRepository {
  constructor(private readonly client: PrismaClient) {}

  async get(access: GalleryAccess, transformationId: string): Promise<GalleryTransformationResult> {
    if (!permitted(access)) return failed("FORBIDDEN");
    if (!validId(transformationId)) return failed("INVALID_REQUEST");
    try {
      const row = await this.client.galleryTransformationOperation.findUnique({
        where: { tenantId_id: { tenantId: access.tenantId, id: transformationId } },
      });
      return row
        ? Object.freeze({ ok: true, value: fromRow(row), replayed: false })
        : failed("NOT_FOUND");
    } catch {
      return failed("PERSISTENCE_FAILURE");
    }
  }

  async compareAndRead(
    access: GalleryAccess,
    transformationId: string,
    expectedVersion: number,
  ): Promise<GalleryTransformationResult> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return failed("INVALID_REQUEST");
    const result = await this.get(access, transformationId);
    if (!result.ok) return result;
    if (result.value.version !== expectedVersion) {
      return failed("STALE_STATE", { expectedVersion, actualVersion: result.value.version });
    }
    if (result.value.state !== "REGISTERED") return failed("INVALID_TRANSITION");
    return result;
  }

  async register(
    access: GalleryAccess,
    request: GalleryTransformationRegistration,
  ): Promise<GalleryTransformationResult> {
    if (!permitted(access)) return failed("FORBIDDEN");
    if (![request.transformationId, request.operationId, request.validationId].every(validId)
      || !validEvidence(request.provenance) || !validDate(request.createdAt)) return failed("INVALID_REQUEST");
    const recipe = canonicalizeGalleryTransformationRecipe(request.recipe);
    if (!recipe || !SHA256.test(recipe.recipeFingerprint)) return failed("INVALID_REQUEST");
    const fingerprint = requestFingerprint(access.tenantId, request, recipe);
    try {
      const row = await this.client.$transaction(async (tx) => {
        const validation = await tx.galleryBinaryValidation.findUnique({
          where: { tenantId_id: { tenantId: access.tenantId, id: request.validationId } },
          select: { state: true },
        });
        if (!validation) throw new Error("VALIDATION_NOT_FOUND");
        if (validation.state !== "VALID") throw new Error("VALIDATION_NOT_VALID");
        return await tx.galleryTransformationOperation.create({
          data: {
            tenantId: access.tenantId,
            id: request.transformationId,
            operationId: request.operationId,
            requestFingerprint: fingerprint,
            validationId: request.validationId,
            recipeVersion: recipe.recipeVersion,
            recipeFingerprint: recipe.recipeFingerprint,
            canonicalRecipe: json(recipe.recipe),
            state: "REGISTERED",
            version: 0,
            provenance: json(request.provenance),
            createdAt: new Date(request.createdAt),
            updatedAt: new Date(request.createdAt),
          },
        });
      });
      return Object.freeze({ ok: true, value: fromRow(row), replayed: false });
    } catch (error) {
      if (error instanceof Error && error.message === "VALIDATION_NOT_FOUND") return failed("NOT_FOUND");
      if (error instanceof Error && error.message === "VALIDATION_NOT_VALID") {
        return failed("AUTHORITATIVE_INPUT_INVALID");
      }
      if (prismaCode(error) === "P2002") {
        try {
          const byOperation = await this.client.galleryTransformationOperation.findUnique({
            where: { tenantId_operationId: { tenantId: access.tenantId, operationId: request.operationId } },
          });
          if (byOperation && byOperation.requestFingerprint !== fingerprint) {
            return failed("IDEMPOTENCY_CONFLICT");
          }
          const existing = byOperation ?? await this.client.galleryTransformationOperation.findUnique({
            where: { tenantId_requestFingerprint: { tenantId: access.tenantId, requestFingerprint: fingerprint } },
          });
          return existing?.requestFingerprint === fingerprint
            ? Object.freeze({ ok: true, value: fromRow(existing), replayed: true })
            : failed("IDEMPOTENCY_CONFLICT");
        } catch {
          return failed("PERSISTENCE_FAILURE");
        }
      }
      return failed(prismaCode(error) === "P2003" ? "NOT_FOUND" : "PERSISTENCE_FAILURE");
    }
  }
}
