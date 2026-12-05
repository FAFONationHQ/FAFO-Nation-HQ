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
      "Registered legacy Catalog reads are deterministic in-process operations backed by approved bundled typed/static data; no runtime health probe applies to that registered path. The separately composed asynchronous canonical runtime depends on durable authorities and is not activated by this manifest.",
  },
  failureContract: {
    modes: ["FAIL_CLOSED"],
    blastRadius: "one product, collection, or Catalog read request",
  },
  degradedModeContract: {
    mode: "NONE",
    reason:
      "Missing or unpublished products remain absent, and unsupported requests cannot infer or fabricate Catalog truth. Canonical denial and infrastructure unavailability cannot authorize static fallback. Governed static presentation remains disabled in production.",
  },
  isolationContract:
    "Contain failure to the exact product, collection, or Catalog read request.",
  replacementContract:
    "A replacement must preserve the provider-neutral CatalogReader contract and its published-only, exact-lookup, collection, destination, and collection-product semantics. Canonical runtime integration must additionally preserve tenant-qualified discovery, exact authority provenance and non-commercial boundaries.",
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
    "The registered legacy Catalog exposes published-product and collection facts from FAFO-specific bundled data. The separately composed canonical runtime consumes tenant-qualified Product Truth and Gallery authorities without acquiring their persistence or mutation authority. Static presentation cannot substitute for canonical authority.",
  persistenceAuthority: "NONE; this manifest owns no persistence.",
  observabilityContract:
    "Expose truthful typed results or absence without fabricating product, publication, capability, inventory, pricing, rights, or provider truth. Canonical discovery distinguishes authoritative allowance, denial, absence and infrastructure unavailability.",
  evidenceContract:
    "Focused manifest tests plus existing Catalog and Store Build contract tests for published listing, exact-slug lookup, collections, destinations, and published products per collection. Separate canonical runtime and governed fallback acceptance evidence is required before activation; simulated mapping approval cannot establish production authority.",
  customerImpact: "DEGRADED_EXPERIENCE",
  roadmap: { classification: "V1", status: "PARTIAL" },
});
