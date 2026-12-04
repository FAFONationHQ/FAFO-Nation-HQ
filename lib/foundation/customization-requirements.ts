import {
  validateArchitectureRequirementRegistry,
  type ArchitectureRequirement,
  type ArchitectureRequirementRegistry,
  type RequirementClassification,
  type RequirementEvidenceClass,
} from "./architecture-requirements";

const APPROVAL_REFERENCE = "owner-approved:nrdc-customization-registry-2026-09-13";
const MEMBER_APPROVAL_REFERENCE = "owner-approved:nrdc-mod-0036-canonical-member-identity-authority";
const AUTHENTICATION_IDENTITY_APPROVAL_REFERENCE = "owner-approved:nrdc-mod-0042-provider-neutral-authentication-identity-authority";
const TENANT_MEMBERSHIP_APPROVAL_REFERENCE = "owner-approved:nrdc-mod-0043-canonical-tenant-membership-authority";

type Input = Readonly<{
  id: number;
  title: string;
  statement: string;
  domain: string;
  passes: readonly number[];
  parents: readonly number[];
  nrdc: string;
  fafo: string;
  classification: RequirementClassification;
  detail?: string;
  evidence: readonly RequirementEvidenceClass[];
  approvalReference?: string;
}>;

const requirement = (input: Input): ArchitectureRequirement => Object.freeze({
  requirementId: `NRDC-REQ-CUST-${input.id.toString().padStart(4, "0")}`,
  lifecycle: "ACTIVE",
  revisions: Object.freeze([Object.freeze({
    revision: 1,
    title: input.title,
    normativeStatement: input.statement,
    architecturalDomain: input.domain,
    architecturalProvenance: Object.freeze([...input.passes]),
    gm001ParentRefs: Object.freeze([...input.parents]),
    ownership: Object.freeze({ nrdc: input.nrdc, fafoConsumerObligation: input.fafo }),
    classification: input.classification,
    classificationDetail: input.detail,
    acceptanceEvidence: Object.freeze([...input.evidence]),
    approvalAuthority: "OWNER",
    approvalReference: input.approvalReference ?? APPROVAL_REFERENCE,
  })]),
});

const U = "UNIT_STATIC" as const;
const D = "DURABLE_REPLAY" as const;
const T = "TENANT_OBJECT_AUTHORIZATION" as const;
const H = "HISTORY_IDENTITY" as const;
const N = "NEUTRAL_CONSUMER" as const;
const F = "FAILURE_ADVERSARIAL" as const;
const A = "ACCESSIBLE_FAFO_CONSUMPTION" as const;
const P = "PRODUCTION_EVIDENCE" as const;

const requirements = [
  requirement({ id: 1, title: "Canonical object vocabulary and identity", statement: "NRDC shall maintain canonical, versioned object identities and vocabulary without provider or tenant-brand substitution.", domain: "SHARED", passes: [5, 6, 7], parents: [1, 4, 46, 52, 53], nrdc: "Own canonical vocabulary and identity.", fafo: "Supply configured identifiers without redefining identity.", classification: "BUILD_NOW", evidence: [U, T, H, N] }),
  requirement({ id: 2, title: "Canonical editor state and immutable revisions", statement: "Canonical editor builds shall be tenant- and owner-bound with immutable revisions, compare-and-swap concurrency, and replay-safe saves.", domain: "EDITOR", passes: [1, 2, 3, 4, 6, 7], parents: [1, 3, 6, 32, 46, 52, 55], nrdc: "Own canonical editor state and history.", fafo: "Consume the canonical state through authorized interfaces.", classification: "BUILD_NOW", detail: "Consume the existing Editor persistence authority.", evidence: [U, D, T, H, N] }),
  requirement({ id: 3, title: "Autosave, response-loss recovery and pending drafts", statement: "Editor clients shall preserve pending work across response loss, conflict, degradation, and reconnect without silent overwrite or merge.", domain: "EDITOR", passes: [1, 2, 3, 4, 6, 7], parents: [3, 32, 55], nrdc: "Own the recovery and reconciliation contract.", fafo: "Supply an accessible client adapter.", classification: "BUILD_NOW", evidence: [U, D, T, F, A] }),
  requirement({ id: 4, title: "Canonical physical units and production geometry", statement: "Production geometry shall use canonical physical units and generalized product- and surface-space coordinates.", domain: "PRODUCTION", passes: [1, 2, 5, 6, 7], parents: [1, 2, 9, 31, 33], nrdc: "Own units and geometry.", fafo: "Supply tenant product geometry configuration.", classification: "BUILD_NOW", evidence: [U, P, N] }),
  requirement({ id: 5, title: "Placement profiles, zones, alignment and centering", statement: "Versioned placement profiles shall define semantic zones, bounds, alignment, and geometric and optical centering.", domain: "PRODUCTION", passes: [1, 2, 4, 7], parents: [1, 2, 5, 9, 10], nrdc: "Own placement semantics.", fafo: "Supply authorized product profiles.", classification: "BUILD_NOW", evidence: [U, T, P, N, A] }),
  requirement({ id: 6, title: "Persistent mirrored/opposing relationships", statement: "Placement relationships shall preserve governed mirrored and opposing relationships across revisions and product transfer.", domain: "PRODUCTION", passes: [1, 2, 7], parents: [1, 2, 9], nrdc: "Own persistent placement relationships.", fafo: "Configure permitted relationships.", classification: "HOOK_NOW", evidence: [U, H, N] }),
  requirement({ id: 7, title: "Rights, consent, provenance and critical-content controls", statement: "Asset use shall require tenant-scoped rights, consent, provenance, critical-content policy, decision reasons, and authority evidence.", domain: "GOVERNANCE", passes: [2, 3, 5, 6, 7], parents: [4, 6, 9, 18, 46, 52], nrdc: "Own neutral rights and evidence authority.", fafo: "Supply approved policy mappings and content decisions.", classification: "BUILD_NOW", evidence: [U, D, T, H, F, N] }),
  requirement({ id: 8, title: "Versioned production policy", statement: "Production policy shall be explicit, versioned, historically resolvable, and separately authorized.", domain: "PRODUCTION", passes: [1, 2, 3, 6, 7], parents: [2, 9, 34], nrdc: "Own the production-policy model.", fafo: "Supply authorized tenant policy values.", classification: "BUILD_NOW", evidence: [U, D, T, H, N] }),
  requirement({ id: 9, title: "Compatibility, qualification and freshness", statement: "Compatibility and qualification shall bind exact configuration coverage, evidence, freshness, and deterministic Unknown behavior.", domain: "PRODUCTION", passes: [1, 2, 3, 4, 6, 7], parents: [2, 9, 11, 18, 34, 46], nrdc: "Own compatibility and qualification decisions.", fafo: "Supply tenant configuration and authorized evidence.", classification: "BUILD_NOW", evidence: [U, D, T, H, F, P, N] }),
  requirement({ id: 10, title: "Versioned production recipe", statement: "A versioned production recipe shall bind canonical design, geometry, policy, method, configuration, and qualifying evidence.", domain: "PRODUCTION", passes: [1, 2, 4, 6, 7], parents: [1, 2, 9, 10, 33, 48], nrdc: "Own canonical recipe identity and history.", fafo: "Select an authorized tenant configuration.", classification: "BUILD_NOW", evidence: [U, D, H, P, N] }),
  requirement({ id: 11, title: "Secure ingestion, storage, validation and transformation", statement: "Asset ingestion, storage, validation, and transformation shall preserve bounded execution, exact lineage, uncertainty, replay, and evidence.", domain: "ASSET_PIPELINE", passes: [2, 3, 5, 6, 7], parents: [4, 6, 9, 31, 37, 46, 48, 55], nrdc: "Own reusable pipeline orchestration.", fafo: "Configure approved adapters and assets.", classification: "BUILD_NOW", detail: "Compose and consume the existing Gallery pipeline foundations.", evidence: [U, D, T, H, F, N] }),
  requirement({ id: 12, title: "Production preview and simulation", statement: "Production preview and simulation shall be deterministically derived from canonical production inputs and remain distinct from marketing mockups.", domain: "RENDERING", passes: [1, 2, 4, 6, 7], parents: [9, 10, 33], nrdc: "Own deterministic production projection.", fafo: "Own tenant presentation of the projection.", classification: "BUILD_NOW", evidence: [U, P, F, N, A] }),
  requirement({ id: 13, title: "Proof, approval, frozen snapshot and artifact binding", statement: "Approval shall bind the exact proof and immutable frozen production snapshot to the resulting production artifact.", domain: "PRODUCTION_AUTHORITY", passes: [2, 3, 4, 6, 7], parents: [1, 10, 46, 52], nrdc: "Own proof, approval, snapshot, and binding authority.", fafo: "Supply authorized customer and operator interaction.", classification: "BUILD_NOW", evidence: [U, D, T, H, F, P] }),
  requirement({ id: 14, title: "Publication, customer presentation and media delivery", statement: "Publication, customer presentation, and media delivery shall remain separate exact-version authorities and fail closed.", domain: "GALLERY_PRESENTATION", passes: [2, 4, 5, 6, 7], parents: [16, 21, 22, 25], nrdc: "Own reusable projection and delivery contracts.", fafo: "Supply curation, accessibility metadata, and branding.", classification: "BUILD_NOW", evidence: [U, D, T, H, F, N, A] }),
  requirement({ id: 15, title: "Product transfer and Design-to-Product Set", statement: "Product transfer shall create an explicit assessed Design-to-Product Set without silently mutating the source design.", domain: "PRODUCTION_COMPOSITION", passes: [1, 2, 6, 7], parents: [1, 2, 11, 23, 26], nrdc: "Own transfer and reassessment semantics.", fafo: "Supply destination product profiles.", classification: "HOOK_NOW", evidence: [U, F, N] }),
  requirement({ id: 16, title: "Governed batch/fleet application", statement: "Batch and fleet application shall be governed, replay-safe, previewable, partially containable, and auditable.", domain: "OPERATIONS", passes: [1, 3, 6, 7], parents: [2, 8, 15, 29, 34, 47], nrdc: "Own reusable batch semantics.", fafo: "Consume them through authorized B2B workflows.", classification: "HOOK_NOW", evidence: [U, D, T, F, N] }),
  requirement({ id: 17, title: "Provider capability and process/color context", statement: "Provider capabilities shall declare supported processes, color context, compatibility, qualification, health, and withdrawal independently of adapters.", domain: "PROVIDER_BOUNDARY", passes: [1, 2, 3, 5, 6, 7], parents: [18, 33, 34, 37, 48, 53], nrdc: "Own the provider-neutral capability contract.", fafo: "Select explicitly configured adapters.", classification: "BUILD_NOW", detail: "Additional adapters may be deferred.", evidence: [U, T, F, N, P] }),
  requirement({ id: 18, title: "Tolerance and dimensioned physical verification", statement: "Manufacturing tolerances and dimensioned physical verification shall be explicit, versioned production evidence.", domain: "PRODUCTION_QUALIFICATION", passes: [1, 2, 5, 6, 7], parents: [9, 18, 31, 37], nrdc: "Own the verification evidence model.", fafo: "Supply authorized physical measurements.", classification: "BUILD_NOW", evidence: [U, D, H, P, N] }),
  requirement({ id: 19, title: "Availability and catalog-publication boundary", statement: "Availability and catalog publication shall consume, and shall not replace, production and publication authority.", domain: "CATALOG", passes: [2, 4, 5, 6, 7], parents: [16, 19, 21, 25], nrdc: "Own the availability boundary.", fafo: "Supply merchandising configuration.", classification: "BUILD_NOW", evidence: [U, T, F, N, A] }),
  requirement({ id: 20, title: "Object authorization, tenancy, privacy and retention", statement: "Every customization object operation shall enforce tenant, owner and object authorization, privacy, and configured retention.", domain: "SHARED_GOVERNANCE", passes: [2, 3, 6, 7], parents: [6, 46, 52, 54], nrdc: "Own reusable enforcement contracts.", fafo: "Supply authorized tenant retention values.", classification: "BUILD_NOW", evidence: [U, D, T, F, N] }),
  requirement({ id: 21, title: "Jobs, recovery, observability, correlation and SLOs", statement: "Customization operations shall expose durable jobs, recovery, correlation, observability, and measurable service-level evidence.", domain: "OPERATIONS", passes: [2, 3, 5, 6, 7], parents: [8, 31, 32, 35, 36, 37, 46, 55], nrdc: "Own domain operational contracts while consuming CP-T1.", fafo: "Supply operating evidence and approved targets.", classification: "BUILD_NOW", detail: "Build the foundation now; hook advanced operational surfaces.", evidence: [U, D, F, N] }),
  requirement({ id: 22, title: "Canonical states/reasons and governed exceptions", statement: "Customization shall use canonical states and reasons plus exact governed exceptions rather than free-form shadow authority.", domain: "GOVERNANCE", passes: [3, 6, 7], parents: [8, 11, 34, 35, 37, 46, 52], nrdc: "Own canonical registries and exception authority.", fafo: "Supply customer-safe wording without changing meaning.", classification: "BUILD_NOW", detail: "Advanced exception workflows may follow the foundation.", evidence: [U, D, T, H, F, N] }),
  requirement({ id: 23, title: "Decision recall, reassessment and blast-radius preview", statement: "Decisions shall be recallable and reassessable when dependencies change, with bounded blast-radius preview.", domain: "GOVERNANCE", passes: [2, 3, 6, 7], parents: [2, 8, 9, 11, 34, 37, 47, 52], nrdc: "Own reassessment and impact semantics.", fafo: "Supply authorized operator workflows.", classification: "BUILD_NOW", detail: "Build recall/reassessment; hook advanced blast-radius simulation.", evidence: [U, D, T, H, F] }),
  requirement({ id: 24, title: "Exact reorder, qualified-equivalent reorder and configuration difference", statement: "Exact reorder and configuration-difference evaluation shall preserve original truth; qualified equivalence requires new evidence.", domain: "PRODUCTION_CONTINUITY", passes: [1, 4, 6, 7], parents: [10, 11, 17, 18, 26, 48, 52], nrdc: "Own comparison and qualification semantics.", fafo: "Supply the reorder customer journey.", classification: "BUILD_NOW", detail: "Build exact reorder and difference; defer qualified-equivalent execution.", evidence: [U, D, H, F, N] }),
  requirement({ id: 25, title: "Headless customization contracts", statement: "Reusable headless services shall expose customization capabilities independently of FAFO routes and presentation.", domain: "PLATFORM_INTERFACE", passes: [6, 7], parents: [1, 6, 30, 53, 54], nrdc: "Own reusable application-service contracts.", fafo: "Consume them as one tenant implementation.", classification: "BUILD_NOW", evidence: [U, T, F, N] }),
  requirement({ id: 26, title: "Governed AI/SART assistance seam", statement: "AI and SART may explain, recommend, and propose using governed facts but shall never authorize production state.", domain: "ASSISTANCE", passes: [4, 6, 7], parents: [11, 13, 35, 51], nrdc: "Own the read-only assistance boundary.", fafo: "Supply optional branded assistance presentation.", classification: "HOOK_NOW", detail: "Build the full assistance experience later.", evidence: [U, T, F, N] }),
  requirement({ id: 27, title: "Custom Shop to Editor journey and optional full B2B environment", statement: "Custom Shop shall compose reusable project, editor, asset, and approval primitives while the full B2B environment remains optional.", domain: "CONSUMER_COMPOSITION", passes: [1, 2, 4, 6, 7], parents: [15, 17, 29, 47, 54], nrdc: "Own reusable workflow primitives.", fafo: "Configure offerings and the flagship journey.", classification: "BUILD_NOW", detail: "Build the Custom Shop to Editor journey; hook and defer full B2B.", evidence: [U, D, T, H, N, A] }),
  requirement({ id: 28, title: "Marketing presentation profile and Variant Preview Matrix", statement: "Variant presentation and marketing profiles shall remain subordinate to canonical production truth.", domain: "PRESENTATION", passes: [2, 4, 5, 6, 7], parents: [10, 16, 21, 24, 33], nrdc: "Own authority separation and reusable presentation contracts.", fafo: "Own tenant visual presentation.", classification: "HOOK_NOW", detail: "Hook the Variant Preview Matrix contract; defer rich marketing execution.", evidence: [U, F, N, A] }),
  requirement({ id: 29, title: "Mobile precision and accessible editor interaction", statement: "Editor interaction shall support accessible mobile precision without weakening canonical geometry or validation.", domain: "UX_ACCESSIBILITY", passes: [4, 6, 7], parents: [5, 12, 31, 32], nrdc: "Own reusable interaction requirements.", fafo: "Implement and prove the flagship user interface.", classification: "BUILD_NOW", evidence: [U, F, N, A] }),
  requirement({ id: 30, title: "Regression and provider-contract infrastructure", statement: "Customization regression and provider-contract infrastructure shall continuously prove authority, isolation, recovery, and compatibility.", domain: "GOVERNANCE_TESTING", passes: [3, 5, 6, 7], parents: [7, 31, 33, 37, 48, 53, 55], nrdc: "Own the reusable evidence harness.", fafo: "Supply flagship fixtures without becoming the only proof.", classification: "BUILD_NOW", evidence: [U, D, T, F, N] }),
  requirement({ id: 31, title: "Canonical HUMAN member identity authority", statement: "NRDC shall durably own exactly one canonical HUMAN member identity where User.id is memberId; lifecycle is ACTIVE or SUSPENDED; legacy identities initialize fail-closed; provider identities, Tenant membership, roles, permissions, trusted context, and GalleryAccess remain separate authorities.", domain: "IDENTITY_AUTHORITY", passes: [2, 3, 6, 7], parents: [6, 34, 46, 54], nrdc: "Own canonical HUMAN member identity, lifecycle, provenance, persistence, and fail-closed evaluation.", fafo: "Consume member authority without redefining identity or deriving Tenant authorization from profile data.", classification: "BUILD_NOW", evidence: [U, D, F, N], approvalReference: MEMBER_APPROVAL_REFERENCE }),
  requirement({ id: 32, title: "Provider-neutral AuthenticationIdentity mapping authority", statement: "NRDC shall durably map an exact verified provider-local identity to one canonical HUMAN memberId, permit multiple provider identity mappings per member, preserve provider neutrality and terminal revocation evidence, prohibit silent reassignment, and grant no Tenant, membership, role, permission, trusted-context, GalleryAccess, or other downstream authorization authority.", domain: "IDENTITY_AUTHORITY", passes: [2, 3, 6, 7], parents: [6, 34, 46, 54], nrdc: "Own exact provider-local identity mapping, uniqueness, lifecycle, verification provenance, and fail-closed resolution.", fafo: "Consume provider-neutral mapping outcomes without selecting a provider or inferring downstream customer authority.", classification: "BUILD_NOW", evidence: [U, D, F, N], approvalReference: AUTHENTICATION_IDENTITY_APPROVAL_REFERENCE }),
  requirement({ id: 33, title: "Canonical TenantMembership authority", statement: "NRDC shall durably own one opaque canonical TenantMembership identity for each exact canonical memberId and tenantId pair; lifecycle is ACTIVE or SUSPENDED with explicit provenance and fail-closed evaluation; roles, permissions, trusted context, GalleryAccess, and Editor authorization remain separate authorities.", domain: "IDENTITY_AUTHORITY", passes: [2, 3, 6, 7], parents: [6, 34, 46, 54], nrdc: "Own canonical Member/Tenant relationship identity, lifecycle, provenance, persistence, and fail-closed evaluation.", fafo: "Consume membership authority without deriving roles, permissions, trusted context, GalleryAccess, or Editor authorization.", classification: "BUILD_NOW", evidence: [U, D, F, N], approvalReference: TENANT_MEMBERSHIP_APPROVAL_REFERENCE }),
] as const;

export const customizationRequirementRegistry: ArchitectureRequirementRegistry =
  validateArchitectureRequirementRegistry(Object.freeze({
    owner: "NRDC Architecture Requirement Registry",
    namespace: "NRDC-REQ-CUST-####",
    requirements: Object.freeze(requirements),
  }));
