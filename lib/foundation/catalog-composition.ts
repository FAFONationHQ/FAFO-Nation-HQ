import { defineCanonicalModuleManifest } from "./modules";

export const catalogReadModelManifest = defineCanonicalModuleManifest({
  schemaVersion: 1,
  id: "NRDC-MOD-0010",
  aliases: ["catalog"],
  name: "Catalog Read Model",
  version: "1.0.0",
  lifecycle: "EXPERIMENTAL",
  scope: "GLOBAL",
  owner: {
    organization: "NRDC",
    package: "catalog",
    source: "lib/catalog/port.ts",
  },
  justificationRef:
    "docs/readiness/nrdc-canonical-module-census-control-plane-conformance-audit-v1.md#nrdc-mod-0010--catalog-read-model",
  capabilities: ["catalog.read"],
  implementation: {
    type: "READ_MODEL",
    providerBinding: { kind: "PROVIDER_NEUTRAL" },
  },
  dependencies: [],
  compatibility: { platform: ">=1.0.0 <2.0.0", modules: {} },
  configurationRequirements: ["approved-bundled-catalog-source"],
  healthContract: {
    applicability: "NOT_APPLICABLE",
    justification:
      "Catalog reads are deterministic in-process operations backed by approved bundled typed/static data; no runtime health probe applies.",
  },
  failureContract: {
    modes: ["FAIL_CLOSED"],
    blastRadius: "one product, collection, or Catalog read request",
  },
  degradedModeContract: {
    mode: "NONE",
    reason:
      "Missing or unpublished products remain absent, and unsupported requests cannot infer or fabricate Catalog truth.",
  },
  isolationContract:
    "Contain failure to the exact product, collection, or Catalog read request.",
  replacementContract:
    "A replacement must preserve the provider-neutral CatalogReader contract and its published-only, exact-lookup, collection, destination, and collection-product semantics.",
  continuityContract: {
    classification: "STATELESS",
    strategy:
      "Serve the approved bundled Catalog artifact in-process and retain truthful absence when a requested published fact is unavailable.",
  },
  recoveryContract:
    "Correct the deployed approved Catalog bundle or configuration; do not introduce runtime recovery machinery or infer missing truth.",
  requalificationContract:
    "Revalidate the exact CatalogReader contract and published-product, collection, destination, and Custom Build availability behavior after correction.",
  reentryContract:
    "Permit re-entry only through an exact authorized Control Plane action after correction and required requalification; no read-side mutation authority is implied.",
  securityBoundary:
    "Read-only server-side Catalog access; approved source changes and intentional lifecycle actions require exact HUMAN authority, while SERVICE receives no mutation or broad policy authority.",
  dataAuthority:
    "The reusable Catalog read contract exposes published-product and collection facts; the current bundled typed/static data remains FAFO-specific source data.",
  persistenceAuthority: "NONE; this manifest owns no persistence.",
  observabilityContract:
    "Expose truthful typed results or absence without fabricating product, publication, capability, inventory, pricing, rights, or provider truth.",
  evidenceContract:
    "Focused manifest tests plus existing Catalog and Store Build contract tests for published listing, exact-slug lookup, collections, destinations, and published products per collection.",
  customerImpact: "DEGRADED_EXPERIENCE",
  roadmap: { classification: "V1", status: "PARTIAL" },
});
