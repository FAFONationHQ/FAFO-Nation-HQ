import type { PrismaProductTruthRepository } from "./prisma-product-truth-repository";
import type {
  CatalogArtworkAuthorityReferenceReader,
  GovernedEditorProductBindingMappingReader,
} from "../catalog/product-truth-gallery-authorities";

export function composeCatalogArtworkReferenceReader(
  repository: Pick<PrismaProductTruthRepository, "discoverArtworkAuthorityReferences">,
): CatalogArtworkAuthorityReferenceReader {
  return {
    async readReferences(context, query) {
      const { lineage } = query;

      if (lineage.tenantId !== context.tenantId) {
        return {
          disposition: "AUTHORITATIVE_DENIAL",
          authorityProvenance: [],
        };
      }

      const result = await repository.discoverArtworkAuthorityReferences({
        tenantId: context.tenantId,
        artworkMasterId: lineage.identity.productionMasterId,
        artworkMasterReferenceVersion: lineage.identity.productionMasterVersion,
        artworkMasterPersistenceVersion: lineage.masterVersion,
        exactAssetId: lineage.identity.assetId,
      });

      if (result.disposition !== "AUTHORITATIVE_ALLOW") {
        return {
          disposition: result.disposition,
          authorityProvenance: result.authorityProvenance,
        };
      }

      const reference = result.references[0];

      if (
        result.references.length !== 1 ||
        reference.tenantId !== context.tenantId ||
        reference.artworkMaster.id !== lineage.identity.productionMasterId ||
        reference.artworkMaster.version !== lineage.identity.productionMasterVersion ||
        reference.artworkMasterPersistenceVersion !== lineage.masterVersion ||
        reference.exactAsset.id !== lineage.identity.assetId
      ) {
        return {
          disposition: "AUTHORITATIVE_DENIAL",
          authorityProvenance: result.authorityProvenance,
        };
      }

      return {
        disposition: "AUTHORITATIVE_ALLOW",
        artworkMaster: reference.artworkMaster,
        exactAsset: reference.exactAsset,
        authorityProvenance: result.authorityProvenance,
      };
    },
  };
}

export const unavailableCommercialMappingReader: GovernedEditorProductBindingMappingReader =
  Object.freeze({
    async readMappings() {
      return { status: "UNAVAILABLE" as const, mappings: [] as const };
    },
  });
