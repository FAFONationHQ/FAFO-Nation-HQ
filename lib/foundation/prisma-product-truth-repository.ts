import { Prisma, type PrismaClient } from "@prisma/client";

import {
  defineCompatibilityDecision,
  defineCompatibilityDecisionKey,
  compatibilityAuthority,
  type CompatibilityAuthorityResult,
  type CompatibilityDecision,
  type CompatibilityDecisionKey,
} from "./product-compatibility.ts";
import {
  defineNationalEdition,
  definePrintableSurface,
  defineProduct,
  defineProductCollection,
  defineProductVariant,
  defineTenantQualifiedIdentity,
  type NationalEditionDefinition,
  type PrintableSurfaceDefinition,
  type ProductCollectionDefinition,
  type ProductDefinition,
  type ProductDefinitionLifecycle,
  type ProductVariantDefinition,
  type TenantQualifiedIdentity,
} from "./product-truth.ts";
import { defineFoundationReference, exactFoundationId, type VersionedFoundationReference } from "./stable-set.ts";

export type ProductPersistenceOperation = Readonly<{
  operationId: string;
  requestFingerprint: string;
  expectedVersion: number;
}>;

export type QualificationPersistenceBindings = Readonly<{
  artworkMasterVersion: number;
  productVersion: number;
  variantVersion: number;
  surfaceVersion: number;
  nationalEditionVersion?: number;
}>;

export type ProductCollectionMembershipInput = Readonly<{
  membershipId: string;
  collection: ProductCollectionDefinition;
  collectionVersion: number;
  product: ProductDefinition;
  productVersion: number;
  variant?: ProductVariantDefinition;
  variantVersion?: number;
  operationId: string;
  requestFingerprint: string;
}>;

export type ProductAuthorityReadDisposition =
  | "AUTHORITATIVE_ALLOW"
  | "AUTHORITATIVE_DENIAL"
  | "CANONICAL_ABSENCE"
  | "INFRASTRUCTURE_UNAVAILABLE";

export type ProductDefinitionReadContract = Readonly<{
  definition: ProductDefinition;
  persistenceVersion: number;
  recordedAt: string;
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

export type ProductDefinitionAuthorityRead = ProductDefinitionReadContract & Readonly<{
  disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL";
  reason?: "NON_ACTIVE_LIFECYCLE";
}>;

export type ProductDiscoveryReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      products: readonly ProductDefinitionAuthorityRead[];
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      products: readonly [];
      reason: "PRODUCTS_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
      authorityProvenance: readonly [];
    }>;

export type ProductRelationshipReadQuery = Readonly<{
  product: TenantQualifiedIdentity;
  variant?: TenantQualifiedIdentity;
  surface?: TenantQualifiedIdentity;
  nationalEdition?: TenantQualifiedIdentity;
}>;

export type ProductRelationshipReadContract = Readonly<{
  product: ProductDefinitionReadContract;
  variant?: Readonly<{ definition: ProductVariantDefinition; persistenceVersion: number; recordedAt: string }>;
  surface?: Readonly<{ definition: PrintableSurfaceDefinition; persistenceVersion: number; recordedAt: string }>;
  nationalEdition?: Readonly<{ definition: NationalEditionDefinition; persistenceVersion: number; recordedAt: string }>;
}>;

export type ProductRelationshipReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL";
      value: ProductRelationshipReadContract;
      reason?: "NON_ACTIVE_LIFECYCLE" | "STALE_PRODUCT_DEFINITION";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      reason: "PRODUCT_RELATIONSHIP_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export type ProductQualificationReadContract = Readonly<{
  decision: CompatibilityDecision;
  persistenceVersion: number;
  invalidationReason?: string;
  recordedAt: string;
  authority: CompatibilityAuthorityResult;
}>;

export type ProductQualificationReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL";
      value: ProductQualificationReadContract;
      reason: CompatibilityAuthorityResult["reason"];
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      reason: "QUALIFICATION_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>;

export type ProductQualificationArtworkCandidateQuery = Readonly<{
  tenantId: string;
  artworkMaster: VersionedFoundationReference;
  artworkMasterPersistenceVersion: number;
  exactAsset: VersionedFoundationReference;
}>;

export type ProductArtworkAuthorityReferenceQuery = Readonly<{
  tenantId: string;
  artworkMasterId: string;
  artworkMasterReferenceVersion: string;
  artworkMasterPersistenceVersion: number;
  exactAssetId: string;
}>;

export type ProductArtworkAuthorityReferenceContract = Readonly<{
  tenantId: string;
  artworkMaster: VersionedFoundationReference;
  artworkMasterPersistenceVersion: number;
  exactAsset: VersionedFoundationReference;
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

export type ProductArtworkAuthorityReferenceReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW";
      references: readonly [ProductArtworkAuthorityReferenceContract];
      reason: "AUTHORITATIVE_ARTWORK_REFERENCE_CONFIRMED";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "AUTHORITATIVE_DENIAL";
      references: readonly [
        ProductArtworkAuthorityReferenceContract,
        ProductArtworkAuthorityReferenceContract,
        ...ProductArtworkAuthorityReferenceContract[],
      ];
      reason: "CONFLICTING_ARTWORK_AUTHORITY_REFERENCES";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      references: readonly [];
      reason: "ARTWORK_AUTHORITY_REFERENCE_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
      authorityProvenance: readonly [];
    }>;

export type ProductQualificationCandidateRelationship = Readonly<{
  product: Readonly<{ identity: TenantQualifiedIdentity; persistenceVersion: number }>;
  variant: Readonly<{ identity: TenantQualifiedIdentity; persistenceVersion: number }>;
  surface: Readonly<{ identity: TenantQualifiedIdentity; persistenceVersion: number }>;
  nationalEdition?: Readonly<{ identity: TenantQualifiedIdentity; persistenceVersion: number }>;
}>;

export type ProductQualificationCandidateReadContract = Readonly<{
  qualification: ProductQualificationReadContract;
  artworkLineage: Readonly<{
    tenantId: string;
    artworkMaster: VersionedFoundationReference;
    artworkMasterPersistenceVersion: number;
    exactAsset: VersionedFoundationReference;
  }>;
  relationship: ProductQualificationCandidateRelationship;
  authorityProvenance: readonly VersionedFoundationReference[];
}>;

export type ProductQualificationAuthorityCandidate = ProductQualificationCandidateReadContract & Readonly<{
  disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL";
  reason: CompatibilityAuthorityResult["reason"];
}>;

export type ProductQualificationCandidateReadResult =
  | Readonly<{
      disposition: "AUTHORITATIVE_ALLOW" | "AUTHORITATIVE_DENIAL";
      candidates: readonly [ProductQualificationAuthorityCandidate, ...ProductQualificationAuthorityCandidate[]];
      reason: "CURRENT_COMPATIBLE_CANDIDATE" | "NO_CURRENT_COMPATIBLE_CANDIDATE";
      authorityProvenance: readonly VersionedFoundationReference[];
    }>
  | Readonly<{
      disposition: "CANONICAL_ABSENCE" | "INFRASTRUCTURE_UNAVAILABLE";
      candidates: readonly [];
      reason: "QUALIFICATION_CANDIDATES_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE";
      authorityProvenance: readonly [];
    }>;

export class ProductAuthorityConflict extends Error {}
export class ProductAuthorityPrerequisiteNotEstablished extends Error {}
export class ProductAuthorityChangedMaterialConflict extends ProductAuthorityConflict {}
export class ProductAuthorityTerminalWithdrawal extends ProductAuthorityConflict {}

type ProductRow = NonNullable<Awaited<ReturnType<PrismaClient["productDefinition"]["findFirst"]>>>;
type VariantRow = NonNullable<Awaited<ReturnType<PrismaClient["productVariant"]["findFirst"]>>>;
type SurfaceRow = NonNullable<Awaited<ReturnType<PrismaClient["productSurface"]["findFirst"]>>>;
type EditionRow = NonNullable<Awaited<ReturnType<PrismaClient["productNationalEdition"]["findFirst"]>>>;
type CollectionRow = NonNullable<Awaited<ReturnType<PrismaClient["productCollection"]["findFirst"]>>>;
type MembershipRow = NonNullable<Awaited<ReturnType<PrismaClient["productCollectionMembership"]["findFirst"]>>>;
type QualificationRow = NonNullable<Awaited<ReturnType<PrismaClient["productArtworkQualification"]["findFirst"]>>>;

function productAuthorityReference(row: ProductRow): VersionedFoundationReference {
  return Object.freeze({ authority: "NRDC-MOD-0045", id: row.id, version: row.definitionVersion });
}

function productDefinitionFromRow(row: ProductRow): ProductDefinition {
  return defineProduct({
    identity: { tenantId: row.tenantId, id: row.id, version: row.definitionVersion },
    lifecycle: row.lifecycle as ProductDefinitionLifecycle,
    variantIds: row.declaredVariantIds as unknown as readonly string[],
    nationalEditionIds: row.declaredNationalEditionIds as unknown as readonly string[],
    collectionIds: row.declaredCollectionIds as unknown as readonly string[],
    providerMappings: row.providerMappings as unknown as ProductDefinition["providerMappings"],
  });
}

function productReadContract(row: ProductRow): ProductDefinitionReadContract {
  return Object.freeze({
    definition: productDefinitionFromRow(row),
    persistenceVersion: row.version,
    recordedAt: row.createdAt.toISOString(),
    authorityProvenance: Object.freeze([productAuthorityReference(row)]),
  });
}

function qualificationDecisionFromRow(row: QualificationRow): CompatibilityDecision {
  return defineCompatibilityDecision({
    decisionId: row.id,
    operationId: row.operationId,
    version: row.decisionVersion,
    key: {
      tenantId: row.tenantId,
      artworkMaster: { authority: row.artworkMasterAuthority, id: row.artworkMasterId, version: row.artworkMasterVersionRef },
      exactAsset: { authority: row.exactAssetAuthority, id: row.exactAssetId, version: row.exactAssetVersion },
      product: { authority: "NRDC-MOD-0045", id: row.productId, version: row.productDefinitionVersion },
      variant: { authority: "NRDC-MOD-0045", id: row.variantId, version: row.variantDefinitionVersion },
      surface: { authority: "NRDC-MOD-0045", id: row.surfaceId, version: row.surfaceDefinitionVersion },
      ...(row.nationalEditionId && row.nationalEditionVersion && row.nationalEditionDefinitionVersion
        ? { nationalEdition: { authority: "NRDC-MOD-0045", id: row.nationalEditionId, version: row.nationalEditionDefinitionVersion } }
        : {}),
      manufacturingCapability: { authority: row.manufacturingAuthority, id: row.manufacturingCapabilityId, version: row.manufacturingCapabilityVersion },
      policy: { authority: row.policyAuthority, id: row.policyId, version: row.policyVersion },
      qualificationVersion: row.qualificationVersion,
    },
    state: row.state,
    evidence: row.evidence as unknown as CompatibilityDecision["evidence"],
    dependencyProvenance: row.dependencyProvenance as unknown as CompatibilityDecision["dependencyProvenance"],
    decidedAt: row.decidedAt.toISOString(),
  });
}

function qualificationProvenance(decision: CompatibilityDecision): readonly VersionedFoundationReference[] {
  return Object.freeze([
    Object.freeze({ authority: "NRDC-MOD-0046", id: decision.decisionId, version: decision.version }),
    ...decision.dependencyProvenance,
  ]);
}

function uniqueAuthorityProvenance(
  references: readonly VersionedFoundationReference[],
): readonly VersionedFoundationReference[] {
  const unique = new Map<string, VersionedFoundationReference>();
  for (const reference of references) {
    const key = JSON.stringify([reference.authority, reference.id, reference.version]);
    if (!unique.has(key)) unique.set(key, Object.freeze({ ...reference }));
  }
  return Object.freeze([...unique.values()]);
}

function artworkAuthorityReferenceResult(
  rows: readonly QualificationRow[],
): ProductArtworkAuthorityReferenceReadResult {
  const referencesByTuple = new Map<string, {
    tenantId: string;
    artworkMaster: VersionedFoundationReference;
    artworkMasterPersistenceVersion: number;
    exactAsset: VersionedFoundationReference;
    authorityProvenance: VersionedFoundationReference[];
  }>();
  for (const row of rows) {
    const artworkMaster = Object.freeze({
      authority: row.artworkMasterAuthority,
      id: row.artworkMasterId,
      version: row.artworkMasterVersionRef,
    });
    const exactAsset = Object.freeze({
      authority: row.exactAssetAuthority,
      id: row.exactAssetId,
      version: row.exactAssetVersion,
    });
    const tupleKey = JSON.stringify([
      row.tenantId,
      artworkMaster.authority,
      artworkMaster.id,
      artworkMaster.version,
      row.artworkMasterVersion,
      exactAsset.authority,
      exactAsset.id,
      exactAsset.version,
    ]);
    const provenance = [artworkMaster, exactAsset, ...qualificationProvenance(qualificationDecisionFromRow(row))];
    const existing = referencesByTuple.get(tupleKey);
    if (existing) {
      existing.authorityProvenance.push(...provenance);
    } else {
      referencesByTuple.set(tupleKey, {
        tenantId: row.tenantId,
        artworkMaster,
        artworkMasterPersistenceVersion: row.artworkMasterVersion,
        exactAsset,
        authorityProvenance: [...provenance],
      });
    }
  }
  const references = [...referencesByTuple.values()].map((reference) => Object.freeze({
    tenantId: reference.tenantId,
    artworkMaster: reference.artworkMaster,
    artworkMasterPersistenceVersion: reference.artworkMasterPersistenceVersion,
    exactAsset: reference.exactAsset,
    authorityProvenance: uniqueAuthorityProvenance(reference.authorityProvenance),
  }));
  if (references.length === 0) {
    return Object.freeze({
      disposition: "CANONICAL_ABSENCE",
      references: Object.freeze([]) as readonly [],
      reason: "ARTWORK_AUTHORITY_REFERENCE_NOT_FOUND",
      authorityProvenance: Object.freeze([]) as readonly [],
    });
  }
  const authorityProvenance = uniqueAuthorityProvenance(
    references.flatMap((reference) => reference.authorityProvenance),
  );
  if (references.length === 1) {
    return Object.freeze({
      disposition: "AUTHORITATIVE_ALLOW",
      references: Object.freeze(references) as unknown as readonly [ProductArtworkAuthorityReferenceContract],
      reason: "AUTHORITATIVE_ARTWORK_REFERENCE_CONFIRMED",
      authorityProvenance,
    });
  }
  return Object.freeze({
    disposition: "AUTHORITATIVE_DENIAL",
    references: Object.freeze(references) as unknown as readonly [
      ProductArtworkAuthorityReferenceContract,
      ProductArtworkAuthorityReferenceContract,
      ...ProductArtworkAuthorityReferenceContract[],
    ],
    reason: "CONFLICTING_ARTWORK_AUTHORITY_REFERENCES",
    authorityProvenance,
  });
}

function qualificationCandidateFromRow(
  row: QualificationRow,
  evaluatedAt: string,
): ProductQualificationAuthorityCandidate {
  const decision = qualificationDecisionFromRow(row);
  const authority = compatibilityAuthority(decision, decision.key, evaluatedAt);
  const authorityProvenance = qualificationProvenance(decision);
  const qualification: ProductQualificationReadContract = Object.freeze({
    decision,
    persistenceVersion: row.version,
    ...(row.invalidationReason ? { invalidationReason: row.invalidationReason } : {}),
    recordedAt: row.createdAt.toISOString(),
    authority,
  });
  return Object.freeze({
    disposition: authority.compatible && !row.invalidationReason
      ? "AUTHORITATIVE_ALLOW"
      : "AUTHORITATIVE_DENIAL",
    reason: row.invalidationReason ? "NON_COMPATIBLE_DECISION" : authority.reason,
    qualification,
    artworkLineage: Object.freeze({
      tenantId: row.tenantId,
      artworkMaster: decision.key.artworkMaster,
      artworkMasterPersistenceVersion: row.artworkMasterVersion,
      exactAsset: decision.key.exactAsset,
    }),
    relationship: Object.freeze({
      product: Object.freeze({
        identity: Object.freeze({ tenantId: row.tenantId, id: row.productId, version: row.productDefinitionVersion }),
        persistenceVersion: row.productVersion,
      }),
      variant: Object.freeze({
        identity: Object.freeze({ tenantId: row.tenantId, id: row.variantId, version: row.variantDefinitionVersion }),
        persistenceVersion: row.variantVersion,
      }),
      surface: Object.freeze({
        identity: Object.freeze({ tenantId: row.tenantId, id: row.surfaceId, version: row.surfaceDefinitionVersion }),
        persistenceVersion: row.surfaceVersion,
      }),
      ...(row.nationalEditionId && row.nationalEditionVersion && row.nationalEditionDefinitionVersion
        ? { nationalEdition: Object.freeze({
            identity: Object.freeze({
              tenantId: row.tenantId,
              id: row.nationalEditionId,
              version: row.nationalEditionDefinitionVersion,
            }),
            persistenceVersion: row.nationalEditionVersion,
          }) }
        : {}),
    }),
    authorityProvenance,
  });
}

function qualificationCandidateSelectionKey(row: QualificationRow): string {
  const decision = qualificationDecisionFromRow(row);
  return JSON.stringify({
    key: decision.key,
    artworkMasterPersistenceVersion: row.artworkMasterVersion,
    productVersion: row.productVersion,
    variantVersion: row.variantVersion,
    surfaceVersion: row.surfaceVersion,
    nationalEditionVersion: row.nationalEditionVersion ?? null,
  });
}

function qualificationCandidateResult(
  rows: readonly QualificationRow[],
  evaluatedAt: string,
): ProductQualificationCandidateReadResult {
  const currentByExactCandidate = new Map<string, QualificationRow>();
  for (const row of rows) {
    const key = qualificationCandidateSelectionKey(row);
    if (!currentByExactCandidate.has(key)) currentByExactCandidate.set(key, row);
  }
  const candidates = [...currentByExactCandidate.values()].map((row) =>
    qualificationCandidateFromRow(row, evaluatedAt));
  if (candidates.length === 0) {
    return Object.freeze({
      disposition: "CANONICAL_ABSENCE",
      candidates: Object.freeze([]) as readonly [],
      reason: "QUALIFICATION_CANDIDATES_NOT_FOUND",
      authorityProvenance: Object.freeze([]) as readonly [],
    });
  }
  const hasAllowance = candidates.some(({ disposition }) => disposition === "AUTHORITATIVE_ALLOW");
  return Object.freeze({
    disposition: hasAllowance ? "AUTHORITATIVE_ALLOW" : "AUTHORITATIVE_DENIAL",
    candidates: Object.freeze(candidates) as readonly [
      ProductQualificationAuthorityCandidate,
      ...ProductQualificationAuthorityCandidate[],
    ],
    reason: hasAllowance ? "CURRENT_COMPATIBLE_CANDIDATE" : "NO_CURRENT_COMPATIBLE_CANDIDATE",
    authorityProvenance: Object.freeze(candidates.flatMap(({ authorityProvenance }) => authorityProvenance)),
  });
}

function isPrismaReadFailure(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError
    || error instanceof Prisma.PrismaClientUnknownRequestError
    || error instanceof Prisma.PrismaClientInitializationError
    || error instanceof Prisma.PrismaClientRustPanicError;
}

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function operation(value: ProductPersistenceOperation): ProductPersistenceOperation {
  if (!Number.isSafeInteger(value.expectedVersion) || value.expectedVersion < 0) throw new Error("expectedVersion must be a nonnegative integer.");
  return Object.freeze({
    operationId: exactFoundationId(value.operationId, "operationId"),
    requestFingerprint: exactFoundationId(value.requestFingerprint, "request fingerprint"),
    expectedVersion: value.expectedVersion,
  });
}

function nextVersion(current: { version: number } | null, expectedVersion: number): number {
  const actualVersion = current?.version ?? 0;
  if (actualVersion !== expectedVersion) throw new ProductAuthorityConflict(`Expected authority version ${expectedVersion}, found ${actualVersion}.`);
  return actualVersion + 1;
}

function exactPositiveVersion(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} must be a positive integer.`);
  return value;
}

function replay<T extends { requestFingerprint: string }>(row: T | null, requestFingerprint: string): T | null {
  if (!row) return null;
  if (row.requestFingerprint !== requestFingerprint) throw new ProductAuthorityChangedMaterialConflict("Operation identity was reused with changed material.");
  return row;
}

function translatePersistenceError(error: unknown): never {
  if (error instanceof ProductAuthorityConflict) throw error;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2003") throw new ProductAuthorityPrerequisiteNotEstablished("Exact tenant-qualified product or Gallery prerequisite is not established.");
    if (error.code === "P2002") throw new ProductAuthorityConflict("Concurrent or duplicate product authority mutation conflicted.");
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/terminally withdrawn/i.test(message)) throw new ProductAuthorityTerminalWithdrawal("Withdrawn qualification or definition authority is terminal.");
  if (/version conflict|40001/i.test(message)) throw new ProductAuthorityConflict("Concurrent product authority version conflict.");
  throw error;
}

function sameTenant(left: string, right: string): void {
  if (left !== right) throw new Error("Product authority relationships cannot cross tenant boundaries.");
}

export class PrismaProductTruthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async writeProduct(input: ProductDefinition, operationInput: ProductPersistenceOperation): Promise<ProductRow> {
    const value = defineProduct(input);
    const op = operation(operationInput);
    const prior = replay(await this.prisma.productDefinition.findUnique({ where: { tenantId_operationId: { tenantId: value.identity.tenantId, operationId: op.operationId } } }), op.requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productDefinition.findFirst({ where: { tenantId: value.identity.tenantId, id: value.identity.id }, orderBy: { version: "desc" } });
    const version = nextVersion(current, op.expectedVersion);
    try {
      return await this.prisma.productDefinition.create({ data: {
        tenantId: value.identity.tenantId,
        id: value.identity.id,
        version,
        definitionVersion: value.identity.version,
        lifecycle: value.lifecycle,
        operationId: op.operationId,
        requestFingerprint: op.requestFingerprint,
        supersedesVersion: current?.version,
        declaredVariantIds: json(value.variantIds),
        declaredNationalEditionIds: json(value.nationalEditionIds),
        declaredCollectionIds: json(value.collectionIds),
        providerMappings: json(value.providerMappings),
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async currentProduct(tenantId: string, productId: string): Promise<ProductRow | null> {
    return this.prisma.productDefinition.findFirst({ where: { tenantId: exactFoundationId(tenantId, "tenantId"), id: exactFoundationId(productId, "productId") }, orderBy: { version: "desc" } });
  }

  async discoverCurrentProducts(tenantIdInput: string): Promise<ProductDiscoveryReadResult> {
    const tenantId = exactFoundationId(tenantIdInput, "tenantId");
    try {
      const rows = await this.prisma.productDefinition.findMany({
        where: { tenantId },
        orderBy: [{ id: "asc" }, { version: "desc" }],
      });
      const currentById = new Map<string, ProductRow>();
      for (const row of rows) if (!currentById.has(row.id)) currentById.set(row.id, row);
      const current = [...currentById.values()];
      if (current.length === 0) {
        return Object.freeze({
          disposition: "CANONICAL_ABSENCE",
          products: Object.freeze([]) as readonly [],
          reason: "PRODUCTS_NOT_FOUND",
          authorityProvenance: Object.freeze([]) as readonly [],
        });
      }
      const products = current.map((row): ProductDefinitionAuthorityRead => {
        const contract = productReadContract(row);
        return Object.freeze({
          ...contract,
          disposition: row.lifecycle === "ACTIVE" ? "AUTHORITATIVE_ALLOW" : "AUTHORITATIVE_DENIAL",
          ...(row.lifecycle === "ACTIVE" ? {} : { reason: "NON_ACTIVE_LIFECYCLE" as const }),
        });
      });
      return Object.freeze({
        disposition: "AUTHORITATIVE_ALLOW",
        products: Object.freeze(products),
        authorityProvenance: Object.freeze(products.flatMap(({ authorityProvenance }) => authorityProvenance)),
      });
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        products: Object.freeze([]) as readonly [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: Object.freeze([]) as readonly [],
      });
    }
  }

  async resolveProductRelationships(queryInput: ProductRelationshipReadQuery): Promise<ProductRelationshipReadResult> {
    const productIdentity = defineTenantQualifiedIdentity(queryInput.product);
    const variantIdentity = queryInput.variant ? defineTenantQualifiedIdentity(queryInput.variant) : undefined;
    const surfaceIdentity = queryInput.surface ? defineTenantQualifiedIdentity(queryInput.surface) : undefined;
    const editionIdentity = queryInput.nationalEdition ? defineTenantQualifiedIdentity(queryInput.nationalEdition) : undefined;
    for (const related of [variantIdentity, surfaceIdentity, editionIdentity]) {
      if (related) sameTenant(productIdentity.tenantId, related.tenantId);
    }
    if (surfaceIdentity && !variantIdentity) throw new Error("Exact surface resolution requires an exact variant identity.");
    try {
      const exactProduct = await this.prisma.productDefinition.findFirst({
        where: { tenantId: productIdentity.tenantId, id: productIdentity.id, definitionVersion: productIdentity.version },
        orderBy: { version: "desc" },
      });
      if (!exactProduct) return Object.freeze({ disposition: "CANONICAL_ABSENCE", reason: "PRODUCT_RELATIONSHIP_NOT_FOUND", authorityProvenance: Object.freeze([]) });
      const currentProduct = await this.prisma.productDefinition.findFirst({
        where: { tenantId: productIdentity.tenantId, id: productIdentity.id },
        orderBy: { version: "desc" },
      });
      const productContract = productReadContract(exactProduct);
      const authorityProvenance: VersionedFoundationReference[] = [...productContract.authorityProvenance];

      const variantRow = variantIdentity ? await this.prisma.productVariant.findFirst({
        where: {
          tenantId: productIdentity.tenantId,
          id: variantIdentity.id,
          definitionVersion: variantIdentity.version,
          productId: productIdentity.id,
          productVersion: exactProduct.version,
        },
        orderBy: { version: "desc" },
      }) : undefined;
      if (variantIdentity && !variantRow) return Object.freeze({ disposition: "CANONICAL_ABSENCE", reason: "PRODUCT_RELATIONSHIP_NOT_FOUND", authorityProvenance: Object.freeze(authorityProvenance) });
      const variantDefinition = variantRow ? defineProductVariant({
        identity: { tenantId: variantRow.tenantId, id: variantRow.id, version: variantRow.definitionVersion },
        productId: variantRow.productId,
        surfaceIds: variantRow.declaredSurfaceIds as unknown as readonly string[],
        providerMappings: variantRow.providerMappings as unknown as ProductVariantDefinition["providerMappings"],
      }, productContract.definition) : undefined;
      if (variantRow) authorityProvenance.push(Object.freeze({ authority: "NRDC-MOD-0045", id: variantRow.id, version: variantRow.definitionVersion }));

      const surfaceRow = surfaceIdentity && variantRow ? await this.prisma.productSurface.findFirst({
        where: {
          tenantId: productIdentity.tenantId,
          id: surfaceIdentity.id,
          definitionVersion: surfaceIdentity.version,
          productId: productIdentity.id,
          productVersion: exactProduct.version,
          variantId: variantRow.id,
          variantVersion: variantRow.version,
        },
        orderBy: { version: "desc" },
      }) : undefined;
      if (surfaceIdentity && !surfaceRow) return Object.freeze({ disposition: "CANONICAL_ABSENCE", reason: "PRODUCT_RELATIONSHIP_NOT_FOUND", authorityProvenance: Object.freeze(authorityProvenance) });
      const surfaceDefinition = surfaceRow && variantDefinition ? definePrintableSurface({
        identity: { tenantId: surfaceRow.tenantId, id: surfaceRow.id, version: surfaceRow.definitionVersion },
        productId: surfaceRow.productId,
        variantId: surfaceRow.variantId,
      }, productContract.definition, variantDefinition) : undefined;
      if (surfaceRow) authorityProvenance.push(Object.freeze({ authority: "NRDC-MOD-0045", id: surfaceRow.id, version: surfaceRow.definitionVersion }));

      const editionRow = editionIdentity ? await this.prisma.productNationalEdition.findFirst({
        where: {
          tenantId: productIdentity.tenantId,
          id: editionIdentity.id,
          definitionVersion: editionIdentity.version,
          productId: productIdentity.id,
          productVersion: exactProduct.version,
        },
        orderBy: { version: "desc" },
      }) : undefined;
      if (editionIdentity && !editionRow) return Object.freeze({ disposition: "CANONICAL_ABSENCE", reason: "PRODUCT_RELATIONSHIP_NOT_FOUND", authorityProvenance: Object.freeze(authorityProvenance) });
      const editionDefinition = editionRow ? defineNationalEdition({
        identity: { tenantId: editionRow.tenantId, id: editionRow.id, version: editionRow.definitionVersion },
        productId: editionRow.productId,
        editionCode: editionRow.editionCode,
      }, productContract.definition) : undefined;
      if (editionRow) authorityProvenance.push(Object.freeze({ authority: "NRDC-MOD-0045", id: editionRow.id, version: editionRow.definitionVersion }));

      const value: ProductRelationshipReadContract = Object.freeze({
        product: productContract,
        ...(variantRow && variantDefinition ? { variant: Object.freeze({ definition: variantDefinition, persistenceVersion: variantRow.version, recordedAt: variantRow.createdAt.toISOString() }) } : {}),
        ...(surfaceRow && surfaceDefinition ? { surface: Object.freeze({ definition: surfaceDefinition, persistenceVersion: surfaceRow.version, recordedAt: surfaceRow.createdAt.toISOString() }) } : {}),
        ...(editionRow && editionDefinition ? { nationalEdition: Object.freeze({ definition: editionDefinition, persistenceVersion: editionRow.version, recordedAt: editionRow.createdAt.toISOString() }) } : {}),
      });
      if (currentProduct && currentProduct.version !== exactProduct.version) {
        return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", value, reason: "STALE_PRODUCT_DEFINITION", authorityProvenance: Object.freeze(authorityProvenance) });
      }
      if (exactProduct.lifecycle !== "ACTIVE") {
        return Object.freeze({ disposition: "AUTHORITATIVE_DENIAL", value, reason: "NON_ACTIVE_LIFECYCLE", authorityProvenance: Object.freeze(authorityProvenance) });
      }
      return Object.freeze({ disposition: "AUTHORITATIVE_ALLOW", value, authorityProvenance: Object.freeze(authorityProvenance) });
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({ disposition: "INFRASTRUCTURE_UNAVAILABLE", reason: "PERSISTENCE_UNAVAILABLE", authorityProvenance: Object.freeze([]) });
    }
  }

  async writeVariant(input: ProductVariantDefinition, parent: ProductDefinition, productVersionInput: number, operationInput: ProductPersistenceOperation): Promise<VariantRow> {
    const product = defineProduct(parent);
    const value = defineProductVariant(input, product);
    const productVersion = exactPositiveVersion(productVersionInput, "productVersion");
    const op = operation(operationInput);
    const prior = replay(await this.prisma.productVariant.findUnique({ where: { tenantId_operationId: { tenantId: value.identity.tenantId, operationId: op.operationId } } }), op.requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productVariant.findFirst({ where: { tenantId: value.identity.tenantId, id: value.identity.id }, orderBy: { version: "desc" } });
    const version = nextVersion(current, op.expectedVersion);
    try {
      return await this.prisma.productVariant.create({ data: {
        tenantId: value.identity.tenantId,
        id: value.identity.id,
        version,
        definitionVersion: value.identity.version,
        productId: value.productId,
        productVersion,
        operationId: op.operationId,
        requestFingerprint: op.requestFingerprint,
        supersedesVersion: current?.version,
        declaredSurfaceIds: json(value.surfaceIds),
        providerMappings: json(value.providerMappings),
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async writeSurface(
    input: PrintableSurfaceDefinition,
    productInput: ProductDefinition,
    variantInput: ProductVariantDefinition,
    productVersionInput: number,
    variantVersionInput: number,
    operationInput: ProductPersistenceOperation,
  ): Promise<SurfaceRow> {
    const product = defineProduct(productInput);
    const variant = defineProductVariant(variantInput, product);
    const value = definePrintableSurface(input, product, variant);
    const op = operation(operationInput);
    const prior = replay(await this.prisma.productSurface.findUnique({ where: { tenantId_operationId: { tenantId: value.identity.tenantId, operationId: op.operationId } } }), op.requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productSurface.findFirst({ where: { tenantId: value.identity.tenantId, id: value.identity.id }, orderBy: { version: "desc" } });
    const version = nextVersion(current, op.expectedVersion);
    try {
      return await this.prisma.productSurface.create({ data: {
        tenantId: value.identity.tenantId,
        id: value.identity.id,
        version,
        definitionVersion: value.identity.version,
        productId: value.productId,
        productVersion: exactPositiveVersion(productVersionInput, "productVersion"),
        variantId: value.variantId,
        variantVersion: exactPositiveVersion(variantVersionInput, "variantVersion"),
        operationId: op.operationId,
        requestFingerprint: op.requestFingerprint,
        supersedesVersion: current?.version,
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async writeNationalEdition(input: NationalEditionDefinition, parent: ProductDefinition, productVersionInput: number, operationInput: ProductPersistenceOperation): Promise<EditionRow> {
    const product = defineProduct(parent);
    const value = defineNationalEdition(input, product);
    const op = operation(operationInput);
    const prior = replay(await this.prisma.productNationalEdition.findUnique({ where: { tenantId_operationId: { tenantId: value.identity.tenantId, operationId: op.operationId } } }), op.requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productNationalEdition.findFirst({ where: { tenantId: value.identity.tenantId, id: value.identity.id }, orderBy: { version: "desc" } });
    const version = nextVersion(current, op.expectedVersion);
    try {
      return await this.prisma.productNationalEdition.create({ data: {
        tenantId: value.identity.tenantId,
        id: value.identity.id,
        version,
        definitionVersion: value.identity.version,
        productId: value.productId,
        productVersion: exactPositiveVersion(productVersionInput, "productVersion"),
        editionCode: value.editionCode,
        operationId: op.operationId,
        requestFingerprint: op.requestFingerprint,
        supersedesVersion: current?.version,
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async writeCollection(input: ProductCollectionDefinition, operationInput: ProductPersistenceOperation): Promise<CollectionRow> {
    const value = defineProductCollection(input);
    const op = operation(operationInput);
    const prior = replay(await this.prisma.productCollection.findUnique({ where: { tenantId_operationId: { tenantId: value.identity.tenantId, operationId: op.operationId } } }), op.requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productCollection.findFirst({ where: { tenantId: value.identity.tenantId, id: value.identity.id }, orderBy: { version: "desc" } });
    const version = nextVersion(current, op.expectedVersion);
    try {
      return await this.prisma.productCollection.create({ data: {
        tenantId: value.identity.tenantId,
        id: value.identity.id,
        version,
        definitionVersion: value.identity.version,
        operationId: op.operationId,
        requestFingerprint: op.requestFingerprint,
        supersedesVersion: current?.version,
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async addCollectionMembership(input: ProductCollectionMembershipInput): Promise<MembershipRow> {
    const collection = defineProductCollection(input.collection);
    const product = defineProduct(input.product);
    sameTenant(collection.identity.tenantId, product.identity.tenantId);
    const variant = input.variant ? defineProductVariant(input.variant, product) : undefined;
    if (variant) sameTenant(collection.identity.tenantId, variant.identity.tenantId);
    if (variant && !collection.variantIds.includes(variant.identity.id)) throw new Error("Collection does not declare the exact variant membership.");
    if (!variant && !collection.productIds.includes(product.identity.id)) throw new Error("Collection does not declare the exact product membership.");
    if ((variant === undefined) !== (input.variantVersion === undefined)) throw new Error("Variant membership requires an exact variant persistence version.");
    const operationId = exactFoundationId(input.operationId, "operationId");
    const requestFingerprint = exactFoundationId(input.requestFingerprint, "request fingerprint");
    const prior = replay(await this.prisma.productCollectionMembership.findUnique({ where: { tenantId_operationId: { tenantId: collection.identity.tenantId, operationId } } }), requestFingerprint);
    if (prior) return prior;
    try {
      return await this.prisma.productCollectionMembership.create({ data: {
        tenantId: collection.identity.tenantId,
        id: exactFoundationId(input.membershipId, "membershipId"),
        collectionId: collection.identity.id,
        collectionVersion: exactPositiveVersion(input.collectionVersion, "collectionVersion"),
        memberKind: variant ? "VARIANT" : "PRODUCT",
        productId: product.identity.id,
        productVersion: exactPositiveVersion(input.productVersion, "productVersion"),
        variantId: variant?.identity.id,
        variantVersion: input.variantVersion,
        operationId,
        requestFingerprint,
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async recordQualification(
    input: CompatibilityDecision,
    bindingsInput: QualificationPersistenceBindings,
    requestFingerprintInput: string,
    expectedVersion: number,
    invalidationReason?: string,
  ): Promise<QualificationRow> {
    const value = defineCompatibilityDecision(input);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error("expectedVersion must be a nonnegative integer.");
    if ((value.state === "STALE" || value.state === "WITHDRAWN") && !invalidationReason) throw new Error("Stale or withdrawn qualification requires a reason.");
    if (value.state === "COMPATIBLE" && !compatibilityAuthority(value, value.key, value.decidedAt).compatible) {
      throw new Error("COMPATIBLE persistence requires fresh authoritative non-conflicting evidence.");
    }
    const requestFingerprint = exactFoundationId(requestFingerprintInput, "request fingerprint");
    const prior = replay(await this.prisma.productArtworkQualification.findUnique({ where: { tenantId_operationId: { tenantId: value.key.tenantId, operationId: value.operationId } } }), requestFingerprint);
    if (prior) return prior;
    const current = await this.prisma.productArtworkQualification.findFirst({ where: { tenantId: value.key.tenantId, id: value.decisionId }, orderBy: { version: "desc" } });
    const version = nextVersion(current, expectedVersion);
    const bindings = {
      artworkMasterVersion: exactPositiveVersion(bindingsInput.artworkMasterVersion, "artworkMasterVersion"),
      productVersion: exactPositiveVersion(bindingsInput.productVersion, "productVersion"),
      variantVersion: exactPositiveVersion(bindingsInput.variantVersion, "variantVersion"),
      surfaceVersion: exactPositiveVersion(bindingsInput.surfaceVersion, "surfaceVersion"),
      ...(bindingsInput.nationalEditionVersion === undefined ? {} : { nationalEditionVersion: exactPositiveVersion(bindingsInput.nationalEditionVersion, "nationalEditionVersion") }),
    };
    if ((value.key.nationalEdition === undefined) !== (bindings.nationalEditionVersion === undefined)) throw new Error("National edition identity and persistence version must be supplied together.");
    try {
      return await this.prisma.productArtworkQualification.create({ data: {
        tenantId: value.key.tenantId,
        id: value.decisionId,
        version,
        decisionVersion: value.version,
        operationId: value.operationId,
        requestFingerprint,
        supersedesVersion: current?.version,
        state: value.state,
        artworkMasterAuthority: value.key.artworkMaster.authority,
        artworkMasterId: value.key.artworkMaster.id,
        artworkMasterVersion: bindings.artworkMasterVersion,
        artworkMasterVersionRef: value.key.artworkMaster.version,
        exactAssetAuthority: value.key.exactAsset.authority,
        exactAssetId: value.key.exactAsset.id,
        exactAssetVersion: value.key.exactAsset.version,
        productId: value.key.product.id,
        productVersion: bindings.productVersion,
        productDefinitionVersion: value.key.product.version,
        variantId: value.key.variant.id,
        variantVersion: bindings.variantVersion,
        variantDefinitionVersion: value.key.variant.version,
        surfaceId: value.key.surface.id,
        surfaceVersion: bindings.surfaceVersion,
        surfaceDefinitionVersion: value.key.surface.version,
        nationalEditionId: value.key.nationalEdition?.id,
        nationalEditionVersion: bindings.nationalEditionVersion,
        nationalEditionDefinitionVersion: value.key.nationalEdition?.version,
        manufacturingAuthority: value.key.manufacturingCapability.authority,
        manufacturingCapabilityId: value.key.manufacturingCapability.id,
        manufacturingCapabilityVersion: value.key.manufacturingCapability.version,
        policyAuthority: value.key.policy.authority,
        policyId: value.key.policy.id,
        policyVersion: value.key.policy.version,
        qualificationVersion: value.key.qualificationVersion,
        evidence: json(value.evidence),
        dependencyProvenance: json(value.dependencyProvenance),
        invalidationReason: invalidationReason ? exactFoundationId(invalidationReason, "invalidation reason") : undefined,
        decidedAt: new Date(value.decidedAt),
      } });
    } catch (error) { translatePersistenceError(error); }
  }

  async discoverQualificationCandidatesForArtwork(
    queryInput: ProductQualificationArtworkCandidateQuery,
    evaluatedAt: string,
  ): Promise<ProductQualificationCandidateReadResult> {
    const tenantId = exactFoundationId(queryInput.tenantId, "tenantId");
    const artworkMaster = defineFoundationReference(queryInput.artworkMaster);
    const exactAsset = defineFoundationReference(queryInput.exactAsset);
    const artworkMasterPersistenceVersion = exactPositiveVersion(
      queryInput.artworkMasterPersistenceVersion,
      "artworkMasterPersistenceVersion",
    );
    try {
      const rows = await this.prisma.productArtworkQualification.findMany({
        where: {
          tenantId,
          artworkMasterAuthority: artworkMaster.authority,
          artworkMasterId: artworkMaster.id,
          artworkMasterVersionRef: artworkMaster.version,
          artworkMasterVersion: artworkMasterPersistenceVersion,
          exactAssetAuthority: exactAsset.authority,
          exactAssetId: exactAsset.id,
          exactAssetVersion: exactAsset.version,
        },
        orderBy: [{ decidedAt: "desc" }, { version: "desc" }, { id: "asc" }],
      });
      return qualificationCandidateResult(rows, evaluatedAt);
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        candidates: Object.freeze([]) as readonly [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: Object.freeze([]) as readonly [],
      });
    }
  }

  async discoverArtworkAuthorityReferences(
    queryInput: ProductArtworkAuthorityReferenceQuery,
  ): Promise<ProductArtworkAuthorityReferenceReadResult> {
    const query = Object.freeze({
      tenantId: exactFoundationId(queryInput.tenantId, "tenantId"),
      artworkMasterId: exactFoundationId(queryInput.artworkMasterId, "artworkMasterId"),
      artworkMasterReferenceVersion: exactFoundationId(
        queryInput.artworkMasterReferenceVersion,
        "artworkMasterReferenceVersion",
      ),
      artworkMasterPersistenceVersion: exactPositiveVersion(
        queryInput.artworkMasterPersistenceVersion,
        "artworkMasterPersistenceVersion",
      ),
      exactAssetId: exactFoundationId(queryInput.exactAssetId, "exactAssetId"),
    });
    try {
      const rows = await this.prisma.productArtworkQualification.findMany({
        where: {
          tenantId: query.tenantId,
          artworkMasterId: query.artworkMasterId,
          artworkMasterVersionRef: query.artworkMasterReferenceVersion,
          artworkMasterVersion: query.artworkMasterPersistenceVersion,
          exactAssetId: query.exactAssetId,
        },
        orderBy: [
          { artworkMasterAuthority: "asc" },
          { exactAssetAuthority: "asc" },
          { exactAssetVersion: "asc" },
          { id: "asc" },
          { version: "desc" },
        ],
      });
      return artworkAuthorityReferenceResult(rows);
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        references: Object.freeze([]) as readonly [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: Object.freeze([]) as readonly [],
      });
    }
  }

  async discoverQualificationCandidatesForProduct(
    queryInput: ProductRelationshipReadQuery,
    evaluatedAt: string,
  ): Promise<ProductQualificationCandidateReadResult> {
    const productIdentity = defineTenantQualifiedIdentity(queryInput.product);
    const variantIdentity = queryInput.variant ? defineTenantQualifiedIdentity(queryInput.variant) : undefined;
    const surfaceIdentity = queryInput.surface ? defineTenantQualifiedIdentity(queryInput.surface) : undefined;
    const editionIdentity = queryInput.nationalEdition
      ? defineTenantQualifiedIdentity(queryInput.nationalEdition)
      : undefined;
    if (!variantIdentity || !surfaceIdentity) {
      throw new Error("Product qualification candidate discovery requires exact variant and surface identities.");
    }
    for (const related of [variantIdentity, surfaceIdentity, editionIdentity]) {
      if (related) sameTenant(productIdentity.tenantId, related.tenantId);
    }
    try {
      const rows = await this.prisma.productArtworkQualification.findMany({
        where: {
          tenantId: productIdentity.tenantId,
          productId: productIdentity.id,
          productDefinitionVersion: productIdentity.version,
          variantId: variantIdentity.id,
          variantDefinitionVersion: variantIdentity.version,
          surfaceId: surfaceIdentity.id,
          surfaceDefinitionVersion: surfaceIdentity.version,
          nationalEditionId: editionIdentity?.id ?? null,
          nationalEditionDefinitionVersion: editionIdentity?.version ?? null,
        },
        orderBy: [{ decidedAt: "desc" }, { version: "desc" }, { id: "asc" }],
      });
      return qualificationCandidateResult(rows, evaluatedAt);
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({
        disposition: "INFRASTRUCTURE_UNAVAILABLE",
        candidates: Object.freeze([]) as readonly [],
        reason: "PERSISTENCE_UNAVAILABLE",
        authorityProvenance: Object.freeze([]) as readonly [],
      });
    }
  }

  async discoverQualificationByExactKey(
    keyInput: CompatibilityDecisionKey,
    evaluatedAt: string,
  ): Promise<ProductQualificationReadResult> {
    const key = defineCompatibilityDecisionKey(keyInput);
    for (const reference of [key.product, key.variant, key.surface, key.nationalEdition]) {
      if (reference && reference.authority !== "NRDC-MOD-0045") throw new Error("Product qualification discovery requires exact NRDC-MOD-0045 authority references.");
    }
    try {
      const row = await this.prisma.productArtworkQualification.findFirst({
        where: {
          tenantId: key.tenantId,
          artworkMasterAuthority: key.artworkMaster.authority,
          artworkMasterId: key.artworkMaster.id,
          artworkMasterVersionRef: key.artworkMaster.version,
          exactAssetAuthority: key.exactAsset.authority,
          exactAssetId: key.exactAsset.id,
          exactAssetVersion: key.exactAsset.version,
          productId: key.product.id,
          productDefinitionVersion: key.product.version,
          variantId: key.variant.id,
          variantDefinitionVersion: key.variant.version,
          surfaceId: key.surface.id,
          surfaceDefinitionVersion: key.surface.version,
          nationalEditionId: key.nationalEdition?.id ?? null,
          nationalEditionDefinitionVersion: key.nationalEdition?.version ?? null,
          manufacturingAuthority: key.manufacturingCapability.authority,
          manufacturingCapabilityId: key.manufacturingCapability.id,
          manufacturingCapabilityVersion: key.manufacturingCapability.version,
          policyAuthority: key.policy.authority,
          policyId: key.policy.id,
          policyVersion: key.policy.version,
          qualificationVersion: key.qualificationVersion,
        },
        orderBy: [{ decidedAt: "desc" }, { version: "desc" }],
      });
      if (!row) return Object.freeze({ disposition: "CANONICAL_ABSENCE", reason: "QUALIFICATION_NOT_FOUND", authorityProvenance: Object.freeze([]) });
      const decision = qualificationDecisionFromRow(row);
      const authority = compatibilityAuthority(decision, key, evaluatedAt);
      const value: ProductQualificationReadContract = Object.freeze({
        decision,
        persistenceVersion: row.version,
        ...(row.invalidationReason ? { invalidationReason: row.invalidationReason } : {}),
        recordedAt: row.createdAt.toISOString(),
        authority,
      });
      return Object.freeze({
        disposition: authority.compatible ? "AUTHORITATIVE_ALLOW" : "AUTHORITATIVE_DENIAL",
        value,
        reason: authority.reason,
        authorityProvenance: qualificationProvenance(decision),
      });
    } catch (error) {
      if (!isPrismaReadFailure(error)) throw error;
      return Object.freeze({ disposition: "INFRASTRUCTURE_UNAVAILABLE", reason: "PERSISTENCE_UNAVAILABLE", authorityProvenance: Object.freeze([]) });
    }
  }

  async currentQualification(tenantId: string, decisionId: string, evaluatedAt: string): Promise<Readonly<{
    row: QualificationRow | null;
    authority: CompatibilityAuthorityResult;
  }>> {
    const row = await this.prisma.productArtworkQualification.findFirst({
      where: { tenantId: exactFoundationId(tenantId, "tenantId"), id: exactFoundationId(decisionId, "decisionId") },
      orderBy: { version: "desc" },
    });
    if (!row) return Object.freeze({ row: null, authority: Object.freeze({ compatible: false, reason: "MISSING_EVIDENCE" }) });
    const decision = qualificationDecisionFromRow(row);
    return Object.freeze({ row, authority: compatibilityAuthority(decision, decision.key, evaluatedAt) });
  }
}
