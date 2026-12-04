import { canonicalTenantId } from "./tenant.ts";
import type { TenantId } from "./scope.ts";
import { defineFoundationReference, exactFoundationId, type VersionedFoundationReference } from "./stable-set.ts";

export const PRODUCT_DEFINITION_LIFECYCLES = ["DRAFT", "ACTIVE", "RETIRED", "WITHDRAWN"] as const;
export type ProductDefinitionLifecycle = (typeof PRODUCT_DEFINITION_LIFECYCLES)[number];

export type TenantQualifiedIdentity = Readonly<{
  tenantId: TenantId;
  id: string;
  version: string;
}>;

export type ProviderProductMapping = Readonly<{
  provider: string;
  providerProductId: string;
  evidence: VersionedFoundationReference;
}>;

export type ProductDefinition = Readonly<{
  identity: TenantQualifiedIdentity;
  lifecycle: ProductDefinitionLifecycle;
  variantIds: readonly string[];
  nationalEditionIds: readonly string[];
  collectionIds: readonly string[];
  providerMappings: readonly ProviderProductMapping[];
}>;

export type ProductVariantDefinition = Readonly<{
  identity: TenantQualifiedIdentity;
  productId: string;
  surfaceIds: readonly string[];
  providerMappings: readonly ProviderProductMapping[];
}>;

export type PrintableSurfaceDefinition = Readonly<{
  identity: TenantQualifiedIdentity;
  productId: string;
  variantId: string;
}>;

export type NationalEditionDefinition = Readonly<{
  identity: TenantQualifiedIdentity;
  productId: string;
  editionCode: string;
}>;

export type ProductCollectionDefinition = Readonly<{
  identity: TenantQualifiedIdentity;
  productIds: readonly string[];
  variantIds: readonly string[];
}>;

export type RegionalPriceVersionReference = Readonly<{
  region: string;
  currency: string;
  priceVersion: VersionedFoundationReference;
  marginPolicy: VersionedFoundationReference;
  authorizedException?: VersionedFoundationReference;
}>;

function uniqueIds(values: readonly string[], label: string): readonly string[] {
  const ids = values.map((value) => exactFoundationId(value, label));
  if (new Set(ids).size !== ids.length) throw new Error(`${label} values must be unique.`);
  return Object.freeze(ids);
}

export function defineTenantQualifiedIdentity(value: TenantQualifiedIdentity): TenantQualifiedIdentity {
  const tenantId = canonicalTenantId(value.tenantId);
  if (tenantId !== value.tenantId) throw new Error("Tenant-qualified identity requires an exact tenantId.");
  return Object.freeze({
    tenantId,
    id: exactFoundationId(value.id, "canonical identity"),
    version: exactFoundationId(value.version, "definition version"),
  });
}

function assertSameTenant(owner: TenantQualifiedIdentity, related: TenantQualifiedIdentity, label: string): void {
  if (owner.tenantId !== related.tenantId) throw new Error(`${label} cannot cross tenant boundaries.`);
}

function defineProviderMapping(value: ProviderProductMapping): ProviderProductMapping {
  return Object.freeze({
    provider: exactFoundationId(value.provider, "provider"),
    providerProductId: exactFoundationId(value.providerProductId, "provider product id"),
    evidence: Object.freeze({
      authority: exactFoundationId(value.evidence.authority, "mapping evidence authority"),
      id: exactFoundationId(value.evidence.id, "mapping evidence id"),
      version: exactFoundationId(value.evidence.version, "mapping evidence version"),
    }),
  });
}

function providerMappings(values: readonly ProviderProductMapping[]): readonly ProviderProductMapping[] {
  const mappings = values.map(defineProviderMapping);
  const keys = mappings.map(({ provider, providerProductId }) => `${provider}\u0000${providerProductId}`);
  if (new Set(keys).size !== keys.length) throw new Error("Provider mappings must be unique evidence, not canonical identity aliases.");
  return Object.freeze(mappings);
}

export function defineProduct(value: ProductDefinition): ProductDefinition {
  const identity = defineTenantQualifiedIdentity(value.identity);
  if (!(PRODUCT_DEFINITION_LIFECYCLES as readonly string[]).includes(value.lifecycle)) throw new Error("Unsupported product lifecycle.");
  return Object.freeze({
    identity,
    lifecycle: value.lifecycle,
    variantIds: uniqueIds(value.variantIds, "variantId"),
    nationalEditionIds: uniqueIds(value.nationalEditionIds, "nationalEditionId"),
    collectionIds: uniqueIds(value.collectionIds, "collectionId"),
    providerMappings: providerMappings(value.providerMappings),
  });
}

export function defineProductVariant(value: ProductVariantDefinition, product: ProductDefinition): ProductVariantDefinition {
  const identity = defineTenantQualifiedIdentity(value.identity);
  assertSameTenant(product.identity, identity, "Product variant");
  if (value.productId !== product.identity.id || !product.variantIds.includes(identity.id)) throw new Error("Variant must explicitly belong to its canonical product.");
  return Object.freeze({
    identity,
    productId: exactFoundationId(value.productId, "productId"),
    surfaceIds: uniqueIds(value.surfaceIds, "surfaceId"),
    providerMappings: providerMappings(value.providerMappings),
  });
}

export function definePrintableSurface(value: PrintableSurfaceDefinition, product: ProductDefinition, variant: ProductVariantDefinition): PrintableSurfaceDefinition {
  const identity = defineTenantQualifiedIdentity(value.identity);
  assertSameTenant(product.identity, identity, "Printable surface");
  assertSameTenant(variant.identity, identity, "Printable surface");
  if (value.productId !== product.identity.id || value.variantId !== variant.identity.id || !variant.surfaceIds.includes(identity.id)) {
    throw new Error("Printable surface must explicitly belong to its canonical product and variant.");
  }
  return Object.freeze({ identity, productId: value.productId, variantId: value.variantId });
}

export function defineNationalEdition(value: NationalEditionDefinition, product: ProductDefinition): NationalEditionDefinition {
  const identity = defineTenantQualifiedIdentity(value.identity);
  assertSameTenant(product.identity, identity, "National edition");
  if (value.productId !== product.identity.id || !product.nationalEditionIds.includes(identity.id)) throw new Error("National edition must explicitly belong to its canonical product.");
  return Object.freeze({ identity, productId: value.productId, editionCode: exactFoundationId(value.editionCode, "edition code") });
}

export function defineProductCollection(value: ProductCollectionDefinition): ProductCollectionDefinition {
  return Object.freeze({
    identity: defineTenantQualifiedIdentity(value.identity),
    productIds: uniqueIds(value.productIds, "collection productId"),
    variantIds: uniqueIds(value.variantIds, "collection variantId"),
  });
}

export function defineRegionalPriceReference(value: RegionalPriceVersionReference): RegionalPriceVersionReference {
  if (!/^[A-Z]{3}$/.test(value.currency)) throw new Error("Regional price currency must be an ISO-style three-letter code.");
  return Object.freeze({
    region: exactFoundationId(value.region, "price region"),
    currency: value.currency,
    priceVersion: defineFoundationReference(value.priceVersion),
    marginPolicy: defineFoundationReference(value.marginPolicy),
    ...(value.authorizedException ? { authorizedException: defineFoundationReference(value.authorizedException) } : {}),
  });
}

export function sameCanonicalIdentity(left: TenantQualifiedIdentity, right: TenantQualifiedIdentity): boolean {
  return left.tenantId === right.tenantId && left.id === right.id && left.version === right.version;
}
