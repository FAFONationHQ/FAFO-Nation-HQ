import type { PrismaClient } from "@prisma/client";
import { composeCatalogRuntimeAdapters } from "./catalog-runtime-adapters";
import { ProductTruthCatalog } from "../catalog/product-truth-catalog";
import type {
  CatalogArtworkAuthorityReferenceReader,
  GovernedEditorProductBindingMappingReader,
} from "../catalog/product-truth-gallery-authorities";

export function composeCatalogRuntime(
  client: PrismaClient,
  authorityReaders: Readonly<{
    artworkReferences: CatalogArtworkAuthorityReferenceReader;
    mappingReader: GovernedEditorProductBindingMappingReader;
  }>,
): ProductTruthCatalog {
  const adapters = composeCatalogRuntimeAdapters(client, authorityReaders);

  return new ProductTruthCatalog({
    productAuthority: adapters.productTruth,
    candidates: adapters.candidates,
    eligibility: adapters.eligibility,
    publication: adapters.publication,
    presentation: adapters.presentation,
  });
}
