import type { PrismaClient } from "@prisma/client";
import { PrismaProductTruthRepository } from "./prisma-product-truth-repository";
import { PrismaQualificationAuthorityReadRepository } from "./prisma-qualification-authority-repository";
import { PrismaGalleryAssetAuthorityBindingRepository } from "../gallery/asset-authority-binding";
import {
  PrismaGalleryRepository,
  PrismaGalleryCustomerPresentationRepository,
} from "../gallery/prisma-repository";
import { ProductBoundCustomerPresentationOrchestrationService } from "../gallery/customer-presentation-orchestration";
import { GalleryEligibilityService } from "../gallery/eligibility-service";
import {
  GalleryPublicationAuthorityService,
  PrismaGalleryPublicationAuthorityRepository,
} from "../gallery/publication-authority";

export function composeCatalogRuntimeAuthorities(client: PrismaClient) {
  const productTruth = new PrismaProductTruthRepository(client);
  const gallery = new PrismaGalleryRepository(client);
  const assetAuthorityBindings =
    new PrismaGalleryAssetAuthorityBindingRepository(client);
  const qualificationAuthorities =
    new PrismaQualificationAuthorityReadRepository(client);
  const eligibility = new GalleryEligibilityService(gallery);
  const publicationRepository =
    new PrismaGalleryPublicationAuthorityRepository(client);
  const publication =
    new GalleryPublicationAuthorityService(publicationRepository);

  const presentations =
    new PrismaGalleryCustomerPresentationRepository(client);
  const presentation =
    new ProductBoundCustomerPresentationOrchestrationService({
      gallery,
      eligibility,
      publication,
      presentations,
    });

  return Object.freeze({
    productTruth,
    gallery,
    assetAuthorityBindings,
    qualificationAuthorities,
    eligibility,
    publication,
    presentation,
  });
}
