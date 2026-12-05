import { parseAuthorityEvidenceTimestamp } from "../domain/authority-evidence";
import { isDeepStrictEqual } from "node:util";
import {
  defineFoundationReference,
  type VersionedFoundationReference,
} from "../foundation/stable-set";
import type {
  ArtworkFirstCatalogQuery,
  ProductFirstCatalogQuery,
  CatalogReadContext,
  CatalogReader,
  CatalogImage,
} from "./port";

export type StaticMappingScope =
  | Readonly<{
      direction: "ARTWORK_FIRST";
      query: ArtworkFirstCatalogQuery;
    }>
  | Readonly<{
      direction: "PRODUCT_FIRST";
      query: ProductFirstCatalogQuery;
    }>;

export type GovernedStaticMapping = Readonly<{
  tenantId: string;
  scope: StaticMappingScope;
  staticSlug: string;
  mappingAuthority: VersionedFoundationReference;
  approvalEvidence: VersionedFoundationReference;
  lifecycle: "ACTIVE" | "STALE" | "WITHDRAWN" | "CONFLICTING";
  source: "AUTHORITATIVE" | "SYNTHETIC_TEST";
  observedAt: string;
  freshUntil: string;
  applicability: "STATIC_PRESENTATION_ONLY";
}>;

export interface GovernedStaticMappingReader {
  readMappings(
    context: CatalogReadContext,
    scope: StaticMappingScope,
  ): Promise<readonly GovernedStaticMapping[]>;
}

export type StaticPresentation = Readonly<{
  slug: string;
  title: string;
  description?: string;
  image: CatalogImage;
  mappingAuthority: VersionedFoundationReference;
  approvalEvidence: VersionedFoundationReference;
}>;

function timestamp(value: string): number {
  return parseAuthorityEvidenceTimestamp(value)?.epochMilliseconds
    ?? Number.NaN;
}

export interface StaticMappingApprovalVerifier {
  verifyApproval(
    context: CatalogReadContext,
    scope: StaticMappingScope,
    mapping: GovernedStaticMapping,
  ): Promise<boolean>;
}

function scopeTenantIsExact(
  tenantId: string,
  scope: StaticMappingScope,
): boolean {
  if (!tenantId || tenantId.trim() !== tenantId) return false;

  if (scope.direction === "ARTWORK_FIRST") {
    return scope.query.lineage.tenantId === tenantId;
  }

  if (scope.direction !== "PRODUCT_FIRST") return false;

  const { product, variant, surface, nationalEdition } = scope.query;

  return product.tenantId === tenantId &&
    [variant, surface, nationalEdition].every(
      (identity) => identity === undefined || identity.tenantId === tenantId,
    );
}

export async function readGovernedStaticPresentation(
  context: CatalogReadContext,
  scope: StaticMappingScope,
  mappings: GovernedStaticMappingReader,
  catalog: Pick<CatalogReader, "getPublishedProduct">,
  approvalVerifier?: StaticMappingApprovalVerifier,
): Promise<StaticPresentation | undefined> {
  try {
    const evaluatedAt = timestamp(context.evaluatedAt);
    if (!Number.isFinite(evaluatedAt)) return undefined;

    if (!approvalVerifier || !scopeTenantIsExact(context.tenantId, scope)) return undefined;

    const records = await mappings.readMappings(context, scope);
    if (records.length !== 1) return undefined;

    const mapping = records[0];

    if (
      mapping.tenantId !== context.tenantId ||
      !isDeepStrictEqual(mapping.scope, scope) ||
      mapping.lifecycle !== "ACTIVE" ||
      mapping.source !== "AUTHORITATIVE" ||
      mapping.applicability !== "STATIC_PRESENTATION_ONLY" ||
      !mapping.staticSlug ||
      mapping.staticSlug.trim() !== mapping.staticSlug
    ) return undefined;

    const observedAt = timestamp(mapping.observedAt);
    const freshUntil = timestamp(mapping.freshUntil);

    if (
      !Number.isFinite(observedAt) ||
      !Number.isFinite(freshUntil) ||
      observedAt > evaluatedAt ||
      freshUntil < evaluatedAt ||
      freshUntil < observedAt
    ) return undefined;

    const mappingAuthority = defineFoundationReference(
      mapping.mappingAuthority,
    );
    const approvalEvidence = defineFoundationReference(
      mapping.approvalEvidence,
    );

    if (await approvalVerifier.verifyApproval(context, scope, mapping) !== true) return undefined;

    const product = catalog.getPublishedProduct(mapping.staticSlug);

    if (!product || product.slug !== mapping.staticSlug) {
      return undefined;
    }

    return Object.freeze({
      slug: product.slug,
      title: product.title,
      description: product.description,
      image: Object.freeze({ ...product.image }),
      mappingAuthority,
      approvalEvidence,
    });
  } catch {
    return undefined;
  }
}
