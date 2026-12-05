import { resolveGovernedStaticFallback } from "../catalog/governed-static-fallback";
import type {
  CatalogReadContext,
  ArtworkFirstCatalogQuery,
  ProductFirstCatalogQuery,
} from "../catalog/port";

import type { PrismaClient } from "@prisma/client";
import { PrismaProductTruthRepository } from "./prisma-product-truth-repository";
import { composeCatalogRuntime } from "./catalog-runtime";
import {
  composeCatalogArtworkReferenceReader,
  unavailableCommercialMappingReader,
} from "./catalog-runtime-readers";

export function composeCatalogProductionRuntime(client: PrismaClient) {
  const repository = new PrismaProductTruthRepository(client);

  return composeCatalogRuntime(client, {
    artworkReferences: composeCatalogArtworkReferenceReader(repository),
    mappingReader: unavailableCommercialMappingReader,
  });
}

/**
 * Static fallback remains disabled until an independently governed,
 * exact canonical-to-static mapping authority is available.
 */
export function composeGovernedCatalogProductionRuntime(client: PrismaClient) {
  const canonical = composeCatalogProductionRuntime(client);

  return Object.freeze({
    async discoverProductsForArtwork(
      context: CatalogReadContext,
      query: ArtworkFirstCatalogQuery,
    ) {
      const result = await canonical.discoverProductsForArtwork(context, query);
      return resolveGovernedStaticFallback(result);
    },

    async discoverArtworkForProduct(
      context: CatalogReadContext,
      query: ProductFirstCatalogQuery,
    ) {
      const result = await canonical.discoverArtworkForProduct(context, query);
      return resolveGovernedStaticFallback(result);
    },
  });
}
