import type { PrismaClient } from "@prisma/client";
import { composeCatalogRuntimeAuthorities } from "./catalog-runtime-authorities";
import {
  GovernedEditorProductBindingResolver,
  ProductTruthCatalogCandidateAuthorityAdapter,
  ProductTruthCatalogGalleryEligibilityAuthorityAdapter,
  ProductTruthCatalogGalleryPublicationAuthorityAdapter,
  ProductTruthCatalogCustomerPresentationAuthorityAdapter,
  type CatalogArtworkAuthorityReferenceReader,
  type GovernedEditorProductBindingMappingReader,
} from "../catalog/product-truth-gallery-authorities";

export function composeCatalogRuntimeAdapters(
  client: PrismaClient,
  authorityReaders: Readonly<{
    artworkReferences: CatalogArtworkAuthorityReferenceReader;
    mappingReader: GovernedEditorProductBindingMappingReader;
  }>,
) {
  const authorities = composeCatalogRuntimeAuthorities(client);
  const bindingResolver = new GovernedEditorProductBindingResolver(
    authorityReaders.mappingReader,
  );

  const nativeDependencies = Object.freeze({
    enumeration: authorities.productTruth,
    assetAuthorityBindings: authorities.assetAuthorityBindings,
    qualificationAuthorities: authorities.qualificationAuthorities,
  });

  const governedDependencies = Object.freeze({
    ...nativeDependencies,
    bindingResolver,
  });

  const candidates = new ProductTruthCatalogCandidateAuthorityAdapter({
    ...nativeDependencies,
    artworkReferences: authorityReaders.artworkReferences,
    gallery: authorities.gallery,
  });

  const eligibility = new ProductTruthCatalogGalleryEligibilityAuthorityAdapter({
    ...governedDependencies,
    eligibility: authorities.eligibility,
  });

  const publication = new ProductTruthCatalogGalleryPublicationAuthorityAdapter({
    publication: authorities.publication,
  });

  const presentation = new ProductTruthCatalogCustomerPresentationAuthorityAdapter({
    ...governedDependencies,
    presentation: authorities.presentation,
  });

  return Object.freeze({
    productTruth: authorities.productTruth,
    candidates,
    eligibility,
    publication,
    presentation,
  });
}
