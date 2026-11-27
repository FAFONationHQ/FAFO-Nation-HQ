# NRDC Canonical Module Census + Control Plane Conformance Audit V1

Date: 2026-09-08

## 1. Executive result

**PASS WITH FINDINGS.** Repository and architecture evidence supports 40 candidate legitimate NRDC modules. Thirty-seven boundaries are resolved and three remain explicitly unresolved. Parent #1–55 was used only as a crosswalk. It did not determine the module count.

No module is classified fully CONFORMANT. That result does not mean every implementation is defective: sixteen mature capabilities substantially satisfy their operational contracts and need only R1 declarative convergence. The largest demonstrated V1 risk is structural: the durable Module Health repository creates a previously unseen module/scope as ACTIVE without health evidence. This conflicts directly with Contract sections 7, 8 and 31.

## 2. Repository state

- Worktree: D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1
- Branch: codex/pre-v1f-canonical-convergence
- HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927
- Initial status: protected dirty worktree with 15 tracked modified files and 108 untracked files in the pre-report manifest; the materialized Control Plane contract was pre-existing.
- Contract: readable; sections 1–40 exactly once and ordered; Governing and Owner Doctrines present.
- Pre-existing dirty state: preserved. Unexpected changes: none at write time; final hash/status verification follows this report.

## 3. Census summary

- Total candidate legitimate modules: **40**
- Resolved boundaries: **37**
- Unresolved boundaries: **3**
- By implementation state: Complete 18; Partial 8; Foundation 10; Hook 2; Planned 2.
- By major domain: foundation/security/control plane 9; storefront/build 4; editor 2; Gallery/publication/presentation 13; Commerce/providers 6; public/later systems 6.

The three unresolved boundaries are Gallery Transformation Pipeline, Commerce Transaction Ledger, and Public Content Surface. They remain one candidate record each for counting; the report does not invent a split.

## 4. Control Plane conformance summary

| Classification | Count |
| --- | ---: |
| CONFORMANT | 0 |
| UNVERIFIED | 8 |
| RETROFIT REQUIRED — R1 DECLARATIVE | 16 |
| RETROFIT REQUIRED — R2 BOUNDED | 15 |
| RETROFIT REQUIRED — R3 STRUCTURAL | 1 |
| REDESIGN REQUIRED | 0 |

No REDESIGN classification is supported. The repository generally preserves authority boundaries, tenant-scoped persistence, idempotency and provider adapters; demonstrated gaps can be addressed by declaration, bounded interfaces/instrumentation, or the one structural health correction.

## 5. V1 priority summary

| Priority | Count |
| --- | ---: |
| P0 V1 RELEASE BLOCKER | 1 |
| P1 V1 REQUIRED | 30 |
| P2 HOOK NOW / AUTOMATE LATER | 6 |
| P3 LATER | 3 |

Priority describes future remediation order only and grants no remediation authority.

## 6. Canonical module register

### NRDC-MOD-0001 — Control Plane Manifest and Composition

- Primary capability and description: Validates static module identity, capability declarations, compatibility, and required/optional composition.
- Implementation / roadmap / boundary: Foundation; V1 / V2 automation; RESOLVED.
- Evidence locations: lib/foundation/modules.ts; lib/foundation/fafo-composition.ts; lib/foundation/commerce/modules.ts. Architecture/readiness: Control Plane Contract sections 2–5, 29, 34; platform-readiness.md. Parent crosswalk: 53, 26, 46, 55.
- Capabilities and dependencies: Provided: Validates static module identity, capability declarations, compatibility, and required/optional composition. Required: none. Optional/operational: configuration, health, events. Fallback/degraded/prohibited: none declared.
- Consumers: FAFO composition, payment provider registry, Stripe and PayPal manifests.
- Authority / persistence / scope / security: Module-definition/composition truth; no persisted authority.  Tenant scope: GLOBAL_OR_TENANT schema; composition itself global. Trust boundary is server-side code. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Manifest schema v1, semver and platform/module compatibility validation.
- Lifecycle / health / failure / blast radius: EXPERIMENTAL/SUPPORTED/DEPRECATED/RETIRED; static enablement. Health: Separate health type; manifest does not declare the complete mandatory health contract. Failure: FAIL CLOSED on invalid manifests or missing required module. Blast radius: composition being resolved.
- Continuity / state / replacement / requalification / re-entry: Last-known-valid/fail-static behavior is not implemented. STATELESS. Replacement: Implementations can be substituted by module/capability identity; qualification rules incomplete. Requalification/re-entry: Recovery/re-entry/provenance are outside manifest schema; declarative tests cover composition.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. tests/unit/foundation-modules.test.mjs; tests/unit/platform-foundations.test.mjs. No migration.
- Open evidence gaps: Mandatory manifest semantics for failure, blast radius, continuity, security, authority, evidence, requalification and re-entry are absent.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0002 — Module Configuration Registry

- Primary capability and description: Defines tenant/environment module configuration, versioning, secret references and persistence port.
- Implementation / roadmap / boundary: Foundation; V1 foundation / V2 control-plane consumption; RESOLVED.
- Evidence locations: lib/foundation/configuration.ts; PlatformModuleConfiguration in prisma/schema.prisma. Architecture/readiness: platform-readiness.md module configuration status. Parent crosswalk: 26, 45, 54.
- Capabilities and dependencies: Provided: Defines tenant/environment module configuration, versioning, secret references and persistence port. Required: tenant scope and PostgreSQL persistence. Optional: manifest composition. Fallback/degraded/prohibited: none declared.
- Consumers: No runtime consumer evidenced; direct persistence tests only.
- Authority / persistence / scope / security: Module configuration truth. Persistence authority is PlatformModuleConfiguration.  Tenant scope: GLOBAL or TENANT via scopeKey and environment; secret values rejected. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral; secret references remain opaque. Positive configuration version and environment-qualified identity.
- Lifecycle / health / failure / blast radius: Enabled flag/version only; no complete lifecycle. Health: NONE EVIDENCED. Failure: FAIL CLOSED validation; repository interface lacks runtime implementation. Blast radius: one module/scope/environment.
- Continuity / state / replacement / requalification / re-entry: Expected-version concept in interface; export port planned. STATE-RECONCILIATION REQUIRED. Replacement: Repository port permits replacement; compatibility/requalification absent. Requalification/re-entry: No recovery, re-entry, or decision provenance contract.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. tests/unit/platform-foundations.test.mjs; tests/unit/commerce-v1d-postgres.integration.test.mjs; migration 20260823000000.
- Open evidence gaps: No runtime repository/consumer and incomplete Control Plane semantics.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0003 — Module Health and Containment

- Primary capability and description: Persists module/tenant health state and guards validated restoration.
- Implementation / roadmap / boundary: Partial; V1; RESOLVED.
- Evidence locations: lib/foundation/modules.ts; lib/platform-prisma-runtime.ts; PlatformModuleHealth. Architecture/readiness: platform-readiness.md; Stripe/PayPal readiness. Parent crosswalk: 8, 46, 55.
- Capabilities and dependencies: Provided: Persists module/tenant health state and guards validated restoration. Required: tenant scope and PostgreSQL. Operational: Ops/events. No fallback declared.
- Consumers: Payment orchestration and provider adapters.
- Authority / persistence / scope / security: Module health truth. Persistence authority is PlatformModuleHealth.  Tenant scope: GLOBAL or TENANT; composite scopeKey/module identity. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. CAS version in persistence; vocabulary is ACTIVE/DEGRADED/CONTAINED/QUARANTINED/RECOVERY_VALIDATION/DISABLED.
- Lifecycle / health / failure / blast radius: Recovery validation required before ACTIVE after containment. Health: Conflicts with contract vocabulary and current() creates absent state as ACTIVE without capability evidence. Failure: ISOLATE/FAIL CLOSED for payment economic work. Blast radius: module plus tenant when scoped.
- Continuity / state / replacement / requalification / re-entry: No autonomous failover; containment preserves payment record. STATE-RECONCILIATION REQUIRED. Replacement: No qualification/compatibility selection contract. Requalification/re-entry: Recovery validation exists; controlled re-entry/monitoring and evidence-derived initial health do not.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. platform-foundations and pre-v1f tests; commerce-v1d PostgreSQL test; migration 20260824143000.
- Open evidence gaps: Default ACTIVE violates evidence-determines-health and UNKNOWN/UNCERTAIN rule; consumers depend on ACTIVE.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R3 STRUCTURAL**; **P0 V1 RELEASE BLOCKER**.

### NRDC-MOD-0004 — Platform Event Envelope

- Primary capability and description: Creates privacy-minimized, scoped, versioned events with severity, classification and provenance.
- Implementation / roadmap / boundary: Foundation; V1; RESOLVED.
- Evidence locations: lib/foundation/events.ts; CommerceEvent schema. Architecture/readiness: platform-readiness.md; Commerce readiness. Parent crosswalk: 8, 37, 46, 51, 52.
- Capabilities and dependencies: Provided: Creates privacy-minimized, scoped, versioned events with severity, classification and provenance. Required: tenant scope. Optional: Ops sink and persistence.
- Consumers: Commerce, payment orchestration, provider event processing, Ops.
- Authority / persistence / scope / security: Canonical operational/domain event envelope; domain modules retain their own truth.  Tenant scope: GLOBAL/TENANT; tenant required for tenant events. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. eventVersion and provenance.
- Lifecycle / health / failure / blast radius: Immutable envelope; no sink lifecycle. Health: NONE EVIDENCED for event transport. Failure: FAIL CLOSED on malformed input; metadata drops sensitive keys. Blast radius: event.
- Continuity / state / replacement / requalification / re-entry: Sink interface replaceable; delivery guarantees absent. STATELESS envelope / persistence-specific continuity. Replacement: PlatformEventSink port; qualification absent. Requalification/re-entry: Decision provenance supported; requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. platform-foundations, commerce persistence/provider tests; migration 20260823000000.
- Open evidence gaps: No general durable sink contract, health, continuity or full manifest.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0005 — Operations Event and Case Management

- Primary capability and description: Ingests platform events and advances durable operator cases.
- Implementation / roadmap / boundary: Partial; V1 foundation / V2 console; RESOLVED.
- Evidence locations: lib/foundation/ops.ts; PrismaOpsEventIngestion in lib/platform-prisma-runtime.ts; PlatformOpsEvent. Architecture/readiness: platform-readiness.md operations/admin row. Parent crosswalk: 8, 37, 41, 47.
- Capabilities and dependencies: Provided: Ingests platform events and advances durable operator cases. Required: Platform Events, scope, PostgreSQL. Optional: module health.
- Consumers: Payment orchestration; later Admin/Ops console.
- Authority / persistence / scope / security: Operational case-state authority.  Tenant scope: GLOBAL/TENANT; scope and source module checked on read/transition. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Explicit case transitions; no module version compatibility declaration.
- Lifecycle / health / failure / blast radius: OPEN→ACKNOWLEDGED→ASSIGNED→RESOLVED→VALIDATED→RESTORED. Health: No health contract for ingestion itself. Failure: ISOLATE; conflicting identity/scope fails closed. Blast radius: event/case.
- Continuity / state / replacement / requalification / re-entry: Durable idempotent ingest; CAS-like transition; no failover. STATE-COMPATIBLE if repository semantics preserved. Replacement: Ports exist; qualification/re-entry absent. Requalification/re-entry: VALIDATED before RESTORED provides requalification evidence; no controlled traffic re-entry.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. platform-foundations and commerce-v1d PostgreSQL/provider tests; migration 20260824143000.
- Open evidence gaps: Missing manifest, service health/continuity declaration and admin authorization integration.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0006 — Tenant Scope Kernel

- Primary capability and description: Defines global/tenant scope identity used by configuration, events, health and Ops.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/foundation/scope.ts. Architecture/readiness: platform-readiness.md server/client and tenant boundaries. Parent crosswalk: 6, 54.
- Capabilities and dependencies: Provided: Defines global/tenant scope identity used by configuration, events, health and Ops. None.
- Consumers: Configuration, events, health, Ops, Commerce providers.
- Authority / persistence / scope / security: Scope identity only; no business truth.  Tenant scope: GLOBAL/TENANT by definition. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Stable scopeKey format; no explicit version.
- Lifecycle / health / failure / blast radius: Stateless. Health: NOT APPLICABLE to pure value kernel. Failure: FAIL CLOSED on empty tenant. Blast radius: operation.
- Continuity / state / replacement / requalification / re-entry: STATELESS. Replacement: Equivalent scope semantics required. Requalification/re-entry: Requalification/re-entry NOT APPLICABLE for pure values.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. platform-foundations tests and downstream PostgreSQL tenant tests.
- Open evidence gaps: Canonical manifest/identity and format compatibility declaration missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0007 — Authorization Policy

- Primary capability and description: Defines roles, permissions, explicit authorization subjects and default-deny checks.
- Implementation / roadmap / boundary: Foundation; V1; RESOLVED.
- Evidence locations: lib/domain/authorization.ts. Architecture/readiness: authentication-and-members.md; platform-readiness.md. Parent crosswalk: 6, 34, 46, 54.
- Capabilities and dependencies: Provided: Defines roles, permissions, explicit authorization subjects and default-deny checks. Required: trusted authenticated subject, which is not implemented.
- Consumers: Gallery repositories/services and future admin/member systems.
- Authority / persistence / scope / security: Permission-decision policy; identity authentication authority absent.  Tenant scope: Subject plus tenant enforced by consuming services; role definitions global. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. No policy version.
- Lifecycle / health / failure / blast radius: Static policy. Health: NONE EVIDENCED. Failure: FAIL CLOSED/default deny. Blast radius: requested operation.
- Continuity / state / replacement / requalification / re-entry: No session/auth provider continuity. NON-FAILOVERABLE until identity authority exists. Replacement: Auth provider may be replaceable behind trusted-subject boundary; qualification absent. Requalification/re-entry: Audit/requalification/re-entry for role changes absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants tests; extensive Gallery permission-denial tests.
- Open evidence gaps: No authentication/session source, policy version, manifest, lifecycle or evidence contract.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0008 — Audit Evidence Policy

- Primary capability and description: Defines minimized audit records and filters secret-like metadata.
- Implementation / roadmap / boundary: Foundation; V1; RESOLVED.
- Evidence locations: lib/domain/audit.ts. Architecture/readiness: security-testing-performance.md; platform-readiness.md. Parent crosswalk: 46, 49, 50, 51, 52.
- Capabilities and dependencies: Provided: Defines minimized audit records and filters secret-like metadata. Required: trusted actor/scope and durable sink, not implemented as a general module.
- Consumers: Future administrative, consent, pricing and continuity decisions.
- Authority / persistence / scope / security: Audit evidence shape, not source-domain authority.  Tenant scope: Tenant field supported; persistence absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. No audit schema version.
- Lifecycle / health / failure / blast radius: Immutable value intent. Health: NONE EVIDENCED. Failure: FAIL CLOSED on unsafe metadata keys. Blast radius: record.
- Continuity / state / replacement / requalification / re-entry: Persistence/recovery UNVERIFIED. Replacement: Sink absent. Requalification/re-entry: Provenance fields exist; requalification/re-entry not applicable to record creation.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants test only; no migration dedicated to general audit.
- Open evidence gaps: No repository, actor authorization integration, manifest, retention or health.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0009 — Consent Policy

- Primary capability and description: Evaluates purpose-specific consent where latest decision and revocation win.
- Implementation / roadmap / boundary: Foundation; V1; RESOLVED.
- Evidence locations: lib/domain/consent.ts. Architecture/readiness: authentication-and-members.md; Gallery readiness. Parent crosswalk: 6, 22, 49.
- Capabilities and dependencies: Provided: Evaluates purpose-specific consent where latest decision and revocation win. Required: identity, purpose, durable consent evidence; persistence absent.
- Consumers: Public member projection, Gallery/editor rights evaluation, World Map.
- Authority / persistence / scope / security: Consent decision policy; durable consent authority not implemented.  Tenant scope: Consumer-scoped; tenant persistence absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. No policy/evidence version.
- Lifecycle / health / failure / blast radius: GRANTED/REVOKED semantics. Health: NONE EVIDENCED. Failure: FAIL CLOSED when consent missing/revoked. Blast radius: disclosure/use.
- Continuity / state / replacement / requalification / re-entry: NON-FAILOVERABLE without durable evidence. Replacement: Equivalent latest-decision semantics required. Requalification/re-entry: Decision evidence supported in values; recovery contract absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants and editor-assets tests.
- Open evidence gaps: No durable authority/repository, manifest or operational evidence.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0010 — Catalog Read Model

- Primary capability and description: Provides provider-neutral product/collection lookup and truthful publication/capability facts.
- Implementation / roadmap / boundary: Partial; V1; RESOLVED.
- Evidence locations: lib/catalog/port.ts; lib/catalog/fafo-storefront-catalog.ts; lib/catalog/index.ts; lib/catalog/remastered.ts. Architecture/readiness: commerce-v1.md; storefront readiness/history. Parent crosswalk: 19, 21, 23.
- Capabilities and dependencies: Provided: Provides provider-neutral product/collection lookup and truthful publication/capability facts. Required: approved static catalog source. Optional: Gallery, inventory, Commerce.
- Consumers: Storefront, custom build, external purchase, Commerce validation.
- Authority / persistence / scope / security: Current catalog truth is typed static FAFO data; provider URLs are mapping facts.  Tenant scope: FAFO deployment/global; tenant model absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Port is neutral; current purchase mappings include Printify URLs. No catalog version/compatibility contract.
- Lifecycle / health / failure / blast radius: AVAILABLE/COMING_SOON and capability statuses; no module lifecycle. Health: NONE EVIDENCED. Failure: FAIL CLOSED through missing/unpublished results; static service continues fail-static.
- Continuity / state / replacement / requalification / re-entry: Last-known bundled data; STATELESS at runtime. Replacement: CatalogReader is replaceable and fixture-tested. Requalification/re-entry: No requalification/re-entry contract.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. catalog-and-build and domain-invariants tests; Storefront route tests; no catalog migration.
- Open evidence gaps: Manifest, tenant declaration, health/freshness and publication evidence integration incomplete.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0011 — Storefront Browse

- Primary capability and description: Renders public catalog, collections, product pages and truthful unavailable states.
- Implementation / roadmap / boundary: Partial; V1; RESOLVED.
- Evidence locations: app/store/**; app/store/_components/ProductCard.tsx; lib/navigation/storefront-hq.ts. Architecture/readiness: architecture.md; commerce-v1.md. Parent crosswalk: 12, 16, 19, 21, 23.
- Capabilities and dependencies: Provided: Renders public catalog, collections, product pages and truthful unavailable states. Required: Catalog. Optional: Gallery presentation, external purchase, custom build.
- Consumers: Public customers.
- Authority / persistence / scope / security: Derived customer view; owns no catalog, publication or commerce truth.  Tenant scope: Public FAFO/global. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Mostly neutral; external provider handoff delegated. Next.js route build only; no module compatibility declaration.
- Lifecycle / health / failure / blast radius: Static/build-time and typed availability states. Health: No runtime health/freshness evidence. Failure: FAIL DEGRADED to truthful noninteractive states. Blast radius: page/product/collection.
- Continuity / state / replacement / requalification / re-entry: Statically generated/fail-static. STATELESS. Replacement: UI replaceable if customer truth invariants preserved. Requalification/re-entry: No formal requalification/re-entry.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. catalog-and-build, store-build, public-routes/accessibility tests; route checker.
- Open evidence gaps: No manifest, health/evidence declaration or completed customer Gallery/native checkout.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0012 — External Purchase Handoff

- Primary capability and description: Maps eligible products to external purchase links while native checkout is absent.
- Implementation / roadmap / boundary: Partial; V1 temporary path; RESOLVED.
- Evidence locations: lib/store/product-actions.ts; catalog purchaseLink data; product pages. Architecture/readiness: commerce-v1.md and Storefront readiness. Parent crosswalk: 19, 20, 48.
- Capabilities and dependencies: Provided: Maps eligible products to external purchase links while native checkout is absent. Required: Catalog and Storefront. Operational: Printify-hosted destinations.
- Consumers: Storefront customers.
- Authority / persistence / scope / security: Does not own transaction/order truth; external provider outcome is outside Commerce.  Tenant scope: FAFO/global product mapping; tenant model absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-bound to Printify URLs with no adapter/manifest. No version.
- Lifecycle / health / failure / blast radius: Action availability derived from catalog. Health: NONE EVIDENCED for link/provider. Failure: FAIL CLOSED when no approved link; external failures not observed. Blast radius: product action.
- Continuity / state / replacement / requalification / re-entry: SAFE FAILURE only. STATELESS. Replacement: Provider-link source could be replaced; qualification absent. Requalification/re-entry: No health, reconciliation, re-entry, transaction evidence or attribution.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. catalog-and-build tests; readiness explicitly says external purchases are not native Commerce evidence.
- Open evidence gaps: Provider coupling and lack of transaction/health boundary.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0013 — Custom Build Capability Gate

- Primary capability and description: Preserves product/tier context and admits only supported custom-build combinations.
- Implementation / roadmap / boundary: Partial; V1; RESOLVED.
- Evidence locations: lib/store/build.ts; build-capabilities.ts; build-context.ts; app/store/build/gallery/review routes. Architecture/readiness: Gold Master Gate B; editor readiness. Parent crosswalk: 1, 2, 5, 9, 10, 17, 23.
- Capabilities and dependencies: Provided: Preserves product/tier context and admits only supported custom-build combinations. Required: Catalog. Optional: Editor, Gallery.
- Consumers: Storefront build/gallery/review route chain.
- Authority / persistence / scope / security: Capability routing only; no editor/production/checkout authority.  Tenant scope: Public route context; tenant/customer identity absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Typed tier/slug context.
- Lifecycle / health / failure / blast radius: AVAILABLE/REVIEW_REQUIRED/NOT_SUPPORTED. Health: NONE EVIDENCED. Failure: FAIL CLOSED/notFound for unsupported combinations. Blast radius: build request.
- Continuity / state / replacement / requalification / re-entry: STATELESS. Replacement: Rules can be replaced by equivalent catalog capability contract. Requalification/re-entry: No requalification/re-entry.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. catalog-and-build and store-build tests.
- Open evidence gaps: Routes remain shells; no manifest, tenant, health or production-rule authority.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0014 — Canonical Editor State Persistence

- Primary capability and description: Persists tenant/owner-bound canonical builds and immutable revision history with CAS/idempotent saves.
- Implementation / roadmap / boundary: Complete; V1 foundation; RESOLVED.
- Evidence locations: lib/domain/editor.ts; lib/editor/repository.ts; lib/editor/prisma-repository.ts; EditorBuild/EditorRevision. Architecture/readiness: editor-phase-1b2a.md; editor-phase-1b2b.md. Parent crosswalk: 1, 3, 6, 10, 31, 33, 46.
- Capabilities and dependencies: Provided: Persists tenant/owner-bound canonical builds and immutable revision history with CAS/idempotent saves. Required: Authorization and PostgreSQL. Optional: Catalog/Gallery inputs.
- Consumers: Autosave coordinator and future editor/approval pipeline.
- Authority / persistence / scope / security: Canonical editor state and revision history. Persistence authority: EditorBuild/EditorRevision.  Tenant scope: TENANT plus guest/customer owner or operator permission. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Expected version, immutable revision fingerprints, stable saveOperationId.
- Lifecycle / health / failure / blast radius: Governed editor lifecycle recorded with state. Health: No module health contract. Failure: FAIL CLOSED on stale, cross-tenant/owner, invalid or conflicting replay. Blast radius: build.
- Continuity / state / replacement / requalification / re-entry: Response-loss/restart safe; STATE-RECONCILIATION REQUIRED. Replacement: Repository contract permits storage replacement with exact history/CAS semantics. Requalification/re-entry: Replay and immutable provenance strong; module requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. editor-domain and editor-persistence PostgreSQL tests; migrations 20260907000000 and 20260907010000.
- Open evidence gaps: Manifest, module health and compatibility/re-entry declarations missing; end-to-end production chain incomplete.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0015 — Editor Autosave and Pending Draft Coordination

- Primary capability and description: Coordinates debounced saves, pending local drafts and response-loss replay.
- Implementation / roadmap / boundary: Partial; V1 hook / V2 UX maturity; RESOLVED.
- Evidence locations: lib/editor/autosave-coordinator.ts; pending-draft-store.ts; save-gateway.ts. Architecture/readiness: editor-phase-1b2b.md. Parent crosswalk: 3, 5, 32, 36.
- Capabilities and dependencies: Provided: Coordinates debounced saves, pending local drafts and response-loss replay. Required: Canonical Editor Persistence. Optional: browser storage/network.
- Consumers: Future editor client.
- Authority / persistence / scope / security: Owns no canonical truth; local pending state is subordinate to server state.  Tenant scope: Per client/build; tenant identity passed through. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Uses expectedVersion and saveOperationId.
- Lifecycle / health / failure / blast radius: Pending/saving/retry coordination; exact UI wiring incomplete. Health: No module health/freshness contract. Failure: FAIL DEGRADED offline/pending; conflicts surface rather than overwrite. Blast radius: client/build.
- Continuity / state / replacement / requalification / re-entry: STATE-RECONCILIATION REQUIRED. Replacement: Client store/gateway replaceable if replay/conflict invariants preserved. Requalification/re-entry: Re-entry after reconnect partially modeled; monitoring absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. editor-autosave unit and PostgreSQL integration tests; readiness report.
- Open evidence gaps: No production UI wiring, manifest, bounded health or complete accessibility evidence.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0016 — Gallery Asset Lineage Registry

- Primary capability and description: Owns design, production master/version, derivative and asset identity/provenance.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/repository.ts; prisma-repository.ts; GalleryDesign/MasterVersion/Derivative/Asset. Architecture/readiness: asset-gallery checkpoints A, B and E. Parent crosswalk: 4, 22, 46, 52.
- Capabilities and dependencies: Provided: Owns design, production master/version, derivative and asset identity/provenance. Required: Authorization and PostgreSQL.
- Consumers: Assessments, ingestion, transformation, eligibility, retrieval, publication.
- Authority / persistence / scope / security: Exclusive Gallery lineage and immutable identity history.  Tenant scope: TENANT on every key/relation. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral; storageReference opaque. Numeric master version plus immutable versionRef.
- Lifecycle / health / failure / blast radius: ACTIVE/SUPERSEDED master versions; immutable fixed records. Health: No module-level health contract. Failure: FAIL CLOSED on lineage, stale version, duplicate identity or tenant mismatch. Blast radius: asset/master.
- Continuity / state / replacement / requalification / re-entry: Durable immutable history; STATE-COMPATIBLE only with exact semantics. Replacement: Repository port exists; replacement must preserve composite tenant lineage. Requalification/re-entry: Historical evidence strong; module requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. Gallery A/B/E tests; migrations 20260907150000, 170000, 230000.
- Open evidence gaps: Manifest, health/continuity declaration and canonical Control Plane ID absent.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0017 — Gallery Rights and Qualification

- Primary capability and description: Records immutable purpose-specific rights assessments and product-context qualification.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/repository.ts; prisma-repository.ts; eligibility-service.ts; GalleryRightsAssessment/Qualification. Architecture/readiness: asset-gallery checkpoint C. Parent crosswalk: 2, 4, 18, 22.
- Capabilities and dependencies: Provided: Records immutable purpose-specific rights assessments and product-context qualification. Required: Gallery Lineage, Authorization, PostgreSQL. Optional: Consent policy and Catalog context.
- Consumers: Gallery Eligibility and Retrieval; future Presentation.
- Authority / persistence / scope / security: Rights assessment and qualification truth; eligibility remains derived separately.  Tenant scope: TENANT and exact asset/master/version. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral; provider qualification is evidence, not authority substitution. Immutable timestamped assessments/coverage keys.
- Lifecycle / health / failure / blast radius: Append-only decisions. Health: No module health/freshness contract. Failure: FAIL CLOSED on absent/denied/review-required/mismatched evidence. Blast radius: asset/product context.
- Continuity / state / replacement / requalification / re-entry: Historical records preserved; STATE-COMPATIBLE. Replacement: Assessment engine replaceable if evidence and coverage semantics preserved. Requalification/re-entry: Requalification cadence/freshness not declared.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. editor-assets, checkpoint C and Gallery PostgreSQL tests; migration 20260907190000.
- Open evidence gaps: Manifest, health and explicit requalification/freshness contract missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0018 — Gallery Storage Operation Ledger

- Primary capability and description: Persists idempotent storage attempts, uncertainty, verification, failure, orphan and cleanup truth.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/storage.ts; GalleryStorageOperation. Architecture/readiness: asset-gallery storage shifts 1–2. Parent crosswalk: 4, 37, 46, 48, 55.
- Capabilities and dependencies: Provided: Persists idempotent storage attempts, uncertainty, verification, failure, orphan and cleanup truth. Required: Authorization, PostgreSQL, Storage Port.
- Consumers: Ingestion bridge, transformation output storage, derivative registration.
- Authority / persistence / scope / security: Storage-operation lifecycle and verified receipt truth.  Tenant scope: TENANT; operation/retry identities tenant-local. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Neutral adapterKey/storageReference. CAS version and request fingerprint.
- Lifecycle / health / failure / blast radius: PENDING/UNCERTAIN/VERIFIED/FAILED/ORPHANED/CLEANUP_PENDING. Health: Object-operation evidence, no module health. Failure: FAIL CLOSED/ISOLATE uncertainty; no silent success. Blast radius: object/operation.
- Continuity / state / replacement / requalification / re-entry: Idempotent replay and explicit reconciliation/cleanup; STATE-RECONCILIATION REQUIRED. Replacement: Storage port replaceable with equivalent observation semantics. Requalification/re-entry: Operation recovery strong; module requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. gallery-storage tests; migrations 20260907233000 and 234500.
- Open evidence gaps: Manifest/module health/adapter qualification contract missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0019 — Provider-Neutral Durable Object Storage

- Primary capability and description: Defines bounded put/head/get/delete and integrity-checked acquisition over opaque references.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/durable-storage.ts. Architecture/readiness: transformation shift 5B. Parent crosswalk: 4, 31, 48, 55.
- Capabilities and dependencies: Provided: Defines bounded put/head/get/delete and integrity-checked acquisition over opaque references. Required: Storage Ledger and a qualified adapter.
- Consumers: Transformation output storage, binary validation bridge, derivative registration.
- Authority / persistence / scope / security: Owns no business eligibility; supplies durable byte observation.  Tenant scope: TENANT required on every operation. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral interface and deterministic adapter. Adapter key and v1 reference/receipt formats.
- Lifecycle / health / failure / blast radius: FOUND/MISSING/UNCERTAIN/FAILED and mutations. Health: Per-operation evidence; no adapter module health. Failure: FAIL CLOSED/ISOLATE with timeouts and integrity mismatch. Blast radius: object/operation.
- Continuity / state / replacement / requalification / re-entry: Safe replay/reconciliation; STATE-RECONCILIATION REQUIRED. Replacement: Adapter contract is explicit; qualification/compatibility metadata absent. Requalification/re-entry: Read-back requalification exists per object; controlled module re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. output-storage and derivative tests; readiness 5B.
- Open evidence gaps: Manifest, adapter registry/qualification and module health absent.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0020 — Cloudflare R2 Storage Adapter

- Primary capability and description: Implements durable object storage through the R2 S3-compatible API.
- Implementation / roadmap / boundary: Complete; V1 implementation option; RESOLVED.
- Evidence locations: lib/gallery/cloudflare-r2-storage-adapter.ts. Architecture/readiness: transformation shift 5B. Parent crosswalk: 48, 55.
- Capabilities and dependencies: Provided: Implements durable object storage through the R2 S3-compatible API. Required: Durable Object Storage contract, R2 credentials/bucket/network.
- Consumers: Gallery storage orchestration when explicitly configured.
- Authority / persistence / scope / security: Provider bytes only; no Gallery/publication authority.  Tenant scope: TENANT encoded into deterministic object key. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Cloudflare R2-bound behind neutral adapter. cloudflare-r2-s3-v1 adapter key; pinned AWS SDK.
- Lifecycle / health / failure / blast radius: Provider calls return stored/found/missing/uncertain/failed. Health: No durable module health/credential freshness/probe contract. Failure: FAIL CLOSED; conditional writes, bounded calls and redacted failures. Blast radius: object/tenant adapter use.
- Continuity / state / replacement / requalification / re-entry: No automatic failover; uncertain outcomes reconcile. STATE-RECONCILIATION REQUIRED. Replacement: Any adapter satisfying durable contract; availability/authorization/qualification not automated. Requalification/re-entry: Object verification exists; adapter requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. output-storage focused tests with mocked SDK; package lock; no live R2 action in closures.
- Open evidence gaps: Manifest, provider health, qualification, operational configuration and re-entry contract.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0021 — Gallery Asset Ingestion

- Primary capability and description: Registers/processes/finalizes exact storage-backed Gallery asset ingestion with immutable attempts.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/ingestion.ts; storage-ingestion-bridge.ts; server-storage-adapter.ts; GalleryIngestionAttempt. Architecture/readiness: Gallery checkpoint D and storage shift 2. Parent crosswalk: 4, 9, 37, 48.
- Capabilities and dependencies: Provided: Registers/processes/finalizes exact storage-backed Gallery asset ingestion with immutable attempts. Required: Lineage Registry, Storage Ledger, Authorization, PostgreSQL.
- Consumers: Binary Validation and Transformation Derivative Registration.
- Authority / persistence / scope / security: Ingestion-attempt/resulting-asset linkage; no qualification/publication authority.  Tenant scope: TENANT and exact lineage. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Neutral storage metadata/acquisition ports. CAS attempt version, operation fingerprint, retries.
- Lifecycle / health / failure / blast radius: REGISTERED→PROCESSING→COMPLETED/FAILED. Health: No module health contract. Failure: FAIL CLOSED and transactional rollback. Blast radius: ingestion attempt/asset.
- Continuity / state / replacement / requalification / re-entry: Retry lineage/idempotency; STATE-RECONCILIATION REQUIRED. Replacement: Ports permit storage replacement; qualification absent. Requalification/re-entry: Attempt replay strong; module re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. checkpoint D and storage shift 2 PostgreSQL tests; migrations 20260907210000 and 235900.
- Open evidence gaps: Manifest, module health and explicit compatibility/requalification missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0022 — Gallery Binary Validation

- Primary capability and description: Streams and validates bounded image bytes, checksum/count, format and PNG structure with immutable evidence.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/binary-validation.ts; GalleryBinaryValidation. Architecture/readiness: asset-gallery-binary-validation-shift-3.md. Parent crosswalk: 4, 9, 31, 37, 46.
- Capabilities and dependencies: Provided: Streams and validates bounded image bytes, checksum/count, format and PNG structure with immutable evidence. Required: Ingestion, Binary Acquisition Port, Authorization, PostgreSQL.
- Consumers: Transformation registration/execution and derivative registration.
- Authority / persistence / scope / security: Binary validity evidence only.  Tenant scope: TENANT and exact ingestion. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral acquisition port. validatorVersion plus bounded limits.
- Lifecycle / health / failure / blast radius: PENDING to VALID/INVALID/UNSUPPORTED/UNKNOWN/INDETERMINATE/FAILED. Health: Per-validation evidence; UNKNOWN not treated valid. No module health. Failure: FAIL CLOSED/ISOLATE. Blast radius: validation/asset.
- Continuity / state / replacement / requalification / re-entry: Immutable terminal evidence and idempotent replay; STATE-COMPATIBLE. Replacement: Validator replaceable only with versioned equivalent evidence. Requalification/re-entry: Revalidation possible with new identity/version; module re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. binary-validation PostgreSQL tests; migrations 20260908001000 and 002000.
- Open evidence gaps: Manifest, module health and supported-format compatibility declaration missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0023 — Gallery Transformation Pipeline

- Primary capability and description: Registers versioned recipes, executes bounded engines, stores/verifies output, validates it and atomically registers derivative lineage.
- Implementation / roadmap / boundary: Complete; V1; UNRESOLVED.
- Evidence locations: lib/gallery/transformation.ts; transformation-execution.ts; durable-storage.ts; transformation-derivative.ts. Architecture/readiness: transformation shifts 4, 5A, 5B, 5C. Parent crosswalk: 4, 9, 18, 31, 33, 37, 48.
- Capabilities and dependencies: Provided: Registers versioned recipes, executes bounded engines, stores/verifies output, validates it and atomically registers derivative lineage. Required: Binary Validation, Storage Ledger/Durable Storage, Lineage, Ingestion, PostgreSQL. Operational: engine.
- Consumers: Gallery Retrieval, Eligibility and later Presentation.
- Authority / persistence / scope / security: Transformation recipe/execution/output registration truth; no qualification/publication authority.  Tenant scope: TENANT and exact source/output lineage. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Engine/storage ports neutral; Sharp and R2 are implementations. Recipe, engine and validator versions; CAS/fingerprints/retry lineage.
- Lifecycle / health / failure / blast radius: REGISTERED operations; CLAIMED/ENGINE_SUCCEEDED/FAILED/UNCERTAIN executions; verified output/immutable registration. Health: Detailed operation evidence; no aggregate module/engine health. Failure: FAIL CLOSED/ISOLATE, bounded resources/timeouts, uncertain outcome preserved. Blast radius: transformation execution/output.
- Continuity / state / replacement / requalification / re-entry: Safe retry and immutable response-loss recovery; STATE-RECONCILIATION REQUIRED. Replacement: Engine/adapter replaceable subject to capabilities and exact evidence; qualification registry absent. Requalification/re-entry: Per-operation revalidation strong; controlled engine re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. Four focused PostgreSQL suites and integrated readiness; migrations 20260908003000–006000.
- Open evidence gaps: Could be one module or recipe/execution/output/registration modules; no independent manifests/health settle split. Aggregate Control Plane metadata absent.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0024 — Gallery Eligibility Resolver

- Primary capability and description: Derives editor eligibility from exact lineage, rights, qualification and product context without owning source facts.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/eligibility-service.ts; lib/domain/editor-assets.ts. Architecture/readiness: Gallery checkpoint C and retrieval closure. Parent crosswalk: 1, 2, 9, 18, 19.
- Capabilities and dependencies: Provided: Derives editor eligibility from exact lineage, rights, qualification and product context without owning source facts. Required: Lineage, Rights/Qualification, Catalog product binding, Authorization.
- Consumers: Gallery Retrieval and Editor reference selection.
- Authority / persistence / scope / security: Derived eligibility decision; source authorities remain separate.  Tenant scope: TENANT/exact asset/product configuration. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Coverage key includes production configuration/method/surface.
- Lifecycle / health / failure / blast radius: ELIGIBLE/REVIEW_REQUIRED/INELIGIBLE-style decision evidence. Health: No freshness/aggregate health contract. Failure: FAIL CLOSED on missing/mismatch. Blast radius: asset/product evaluation.
- Continuity / state / replacement / requalification / re-entry: Stateless derivation over durable facts. Replacement: Rules engine replaceable if authority and reason ordering preserved. Requalification/re-entry: Requalification trigger/freshness unverified.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. editor-assets, Gallery checkpoint and retrieval tests.
- Open evidence gaps: Manifest, explicit rule version/health/requalification contract missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0025 — Gallery Retrieval Read Model

- Primary capability and description: Provides paginated current/historical internal Gallery lineage and authority views.
- Implementation / roadmap / boundary: Complete; V1 internal; RESOLVED.
- Evidence locations: lib/gallery/retrieval.ts; prisma-repository.ts. Architecture/readiness: asset-gallery-retrieval-shift.md. Parent crosswalk: 4, 16, 22.
- Capabilities and dependencies: Provided: Provides paginated current/historical internal Gallery lineage and authority views. Required: Lineage, Assessments, Eligibility, Publication Authority, Authorization.
- Consumers: Trusted server callers; pending Customer Presentation.
- Authority / persistence / scope / security: Owns no new truth; composes authoritative records.  Tenant scope: TENANT and custom-shop.operate permission. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral but internal view contains opaque storage/evidence. CURRENT/EXACT and pagination contracts.
- Lifecycle / health / failure / blast radius: Current versus historical explicit. Health: No module/read-model freshness health. Failure: FAIL CLOSED on forbidden/not found/database failure. Blast radius: query.
- Continuity / state / replacement / requalification / re-entry: Stateless read composition. Replacement: Read model replaceable if exact temporal and authority boundaries remain. Requalification/re-entry: Requalification/re-entry not applicable to pure reads; dependency health declaration absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. gallery-retrieval PostgreSQL tests; no migration; 204/204 closure evidence.
- Open evidence gaps: Manifest and dependency/freshness/observability declaration missing; result is not customer-safe.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0026 — Gallery Publication Authority

- Primary capability and description: Owns exact asset publication state and immutable transition history.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/gallery/publication-authority.ts; GalleryPublicationAuthority/Event. Architecture/readiness: asset-gallery-publication-authority-shift.md. Parent crosswalk: 16, 22, 25, 46, 52.
- Capabilities and dependencies: Provided: Owns exact asset publication state and immutable transition history. Required: Lineage, Authorization, PostgreSQL.
- Consumers: Retrieval; pending Customer Presentation and Media Delivery.
- Authority / persistence / scope / security: Exclusive publication truth for exact asset/version.  Tenant scope: TENANT and exact master/version/asset. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. CAS version, operation ID/fingerprint.
- Lifecycle / health / failure / blast radius: NOT_PUBLISHED→PUBLISHED→WITHDRAWN; withdrawal terminal. Health: No module health contract. Failure: FAIL CLOSED on stale, mismatch, forbidden, invalid transition. Blast radius: asset publication.
- Continuity / state / replacement / requalification / re-entry: Serializable transaction, idempotent replay, immutable events; STATE-RECONCILIATION REQUIRED. Replacement: Repository replacement must preserve exact history/terminal withdrawal. Requalification/re-entry: Transition provenance strong; module recovery/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. publication PostgreSQL tests; migration 20260908007000; 15/15 focused and 204/204 integrated closure.
- Open evidence gaps: Manifest/module health and formal consumer cache invalidation declaration missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0027 — Customer Presentation Projection

- Primary capability and description: Would persist curated presentation/accessibility metadata and expose a customer-safe projection for READY+PUBLISHED assets.
- Implementation / roadmap / boundary: Planned; V1 next shift; RESOLVED.
- Evidence locations: No implementation; proposed files in customer-presentation execution pack.. Architecture/readiness: asset-gallery-customer-presentation-medium-execution-pack.md; post-publication preflight. Parent crosswalk: 12, 16, 22, 25.
- Capabilities and dependencies: Provided: Would persist curated presentation/accessibility metadata and expose a customer-safe projection for READY+PUBLISHED assets. Required: Retrieval, Publication Authority, exact Lineage. Future Media Delivery optional.
- Consumers: Future Storefront Gallery and Viewer.
- Authority / persistence / scope / security: Planned presentation/curation truth distinct from publication and delivery.  Tenant scope: Planned TENANT/exact asset. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Planned provider-neutral opaque mediaId. Planned CAS/events and migration 23; not implemented.
- Lifecycle / health / failure / blast radius: Planned DRAFT→READY→RETIRED. Health: UNVERIFIED. Failure: Planned FAIL CLOSED; not evidence of behavior.
- Continuity / state / replacement / requalification / re-entry: Planned replay-safe state; UNVERIFIED. Replacement: UNVERIFIED. Requalification/re-entry: Design evidence only.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. Readiness/preflight only; migration 23 absent; no tests/source.
- Open evidence gaps: All runtime, persistence, test, manifest and conformance evidence pending.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0028 — Customer Media Delivery

- Primary capability and description: Would authorize and deliver customer-viewable bytes through an opaque provider-neutral media request.
- Implementation / roadmap / boundary: Planned; V1 after Presentation / Viewer prerequisite; RESOLVED.
- Evidence locations: No implementation.. Architecture/readiness: asset-gallery-media-delivery-forward-reconnaissance.md. Parent crosswalk: 16, 22, 25, 48.
- Capabilities and dependencies: Provided: Would authorize and deliver customer-viewable bytes through an opaque provider-neutral media request. Required: Customer Presentation, Publication, verified storage/validation.
- Consumers: Future Master Artwork Viewer.
- Authority / persistence / scope / security: Planned derived byte-delivery eligibility, not publication authority.  Tenant scope: Planned tenant resolution behind opaque media ID. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Planned neutral server proxy over storage adapter. UNVERIFIED.
- Lifecycle / health / failure / blast radius: UNVERIFIED. Health: UNVERIFIED. Failure: Planned FAIL CLOSED; no implemented evidence.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED. Replacement: UNVERIFIED. Requalification/re-entry: Design only.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. Forward reconnaissance only; no source/test/migration.
- Open evidence gaps: Implementation and final boundary depend on completed Customer Presentation.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0029 — Commerce Transaction Ledger

- Primary capability and description: Owns carts, checkout sessions, immutable order snapshots, operations, events, idempotency, manual review and lifecycle transitions.
- Implementation / roadmap / boundary: Complete; V1; UNRESOLVED.
- Evidence locations: lib/foundation/commerce/core.ts; orchestration.ts; transactions.ts; persistence.ts; lib/commerce-prisma-adapter.ts; Commerce schema. Architecture/readiness: commerce-v1.md closure. Parent crosswalk: 14 exception, 20, 27, 28, 29, 46, 50.
- Capabilities and dependencies: Provided: Owns carts, checkout sessions, immutable order snapshots, operations, events, idempotency, manual review and lifecycle transitions. Required: Catalog facts, PostgreSQL. Optional: Payments, Fulfillment, Inventory, accounts.
- Consumers: Payment orchestration, provider webhooks, future checkout/order UI and learning systems.
- Authority / persistence / scope / security: Native Commerce transaction/order truth.  Tenant scope: TENANT; durable tests cover cross-tenant isolation. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral core. CAS cart/version, idempotency fingerprints, event versions and immutable snapshots.
- Lifecycle / health / failure / blast radius: Independent cart/checkout/order/payment/fulfillment/production/shipment states. Health: No single module health contract; operation/review states exist. Failure: FAIL CLOSED/DEGRADED with manual review and isolated state machines. Blast radius: operation/order/line.
- Continuity / state / replacement / requalification / re-entry: Idempotent restart-safe persistence; STATE-RECONCILIATION REQUIRED. Replacement: Persistence ports and provider-neutral models exist; compatibility qualification incomplete. Requalification/re-entry: Recovery behavior strong; module requalification/re-entry absent.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. commerce kernel/V1B/V1C/V1D/PostgreSQL tests; migrations 20260821000000–0824143000; Commerce closed record.
- Open evidence gaps: Could be one ledger module or Cart/Checkout/Orders modules matching declarative definitions; runtime ownership split not formalized. Manifest/health incomplete.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

### NRDC-MOD-0030 — Payment Orchestration

- Primary capability and description: Maintains one logical payment across provider attempts, authorization/capture/reconciliation and containment.
- Implementation / roadmap / boundary: Complete; V1; RESOLVED.
- Evidence locations: lib/foundation/commerce/payment-runtime.ts; observability.ts; lib/commerce-runtime.ts. Architecture/readiness: commerce-v1.md; provider readiness. Parent crosswalk: 14 exception, 20, 48, 50, 55.
- Capabilities and dependencies: Provided: Maintains one logical payment across provider attempts, authorization/capture/reconciliation and containment. Required: Commerce Ledger, Provider Registry/adapter, Module Health, Events/Ops.
- Consumers: Checkout/order lifecycle and provider webhooks.
- Authority / persistence / scope / security: Logical payment/attempt state; provider evidence is normalized input.  Tenant scope: TENANT. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Neutral registry; adapters selected by provider name. Provider manifests and attempt sequence/idempotency.
- Lifecycle / health / failure / blast radius: ATTEMPTED/REQUIRES_ACTION/AUTHORIZED/CAPTURED/UNKNOWN/etc. Health: Consults Module Health; inherits unsafe default ACTIVE initialization. Failure: FAIL CLOSED/ISOLATE contained provider; unknown requires reconciliation. Blast radius: provider attempt/payment.
- Continuity / state / replacement / requalification / re-entry: No uncontrolled failover; method switch is explicit. STATE-RECONCILIATION REQUIRED. Replacement: Adapter substitution possible only through manifest/core contract; qualification automation incomplete. Requalification/re-entry: Recovery tested; controlled re-entry relies on incomplete Health module.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. pre-v1f, Stripe, PayPal and commerce-v1d PostgreSQL tests.
- Open evidence gaps: Own manifest absent; health vocabulary/default issue and full dependency declarations missing.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0031 — Stripe Payments Adapter

- Primary capability and description: Provides Stripe authorization, capture, reconciliation and verified webhook ingestion.
- Implementation / roadmap / boundary: Complete; V1 closed; RESOLVED.
- Evidence locations: lib/integrations/stripe/**; app/api/stripe/webhooks/route.ts. Architecture/readiness: stripe-v1.md. Parent crosswalk: 48, 50, 55.
- Capabilities and dependencies: Provided: Provides Stripe authorization, capture, reconciliation and verified webhook ingestion. Required: Payments, Stripe API/configuration, PostgreSQL. Optional: Checkout/Orders.
- Consumers: Payment Orchestration.
- Authority / persistence / scope / security: Provider evidence only; Commerce owns logical payment/order truth.  Tenant scope: TENANT manifest; signed correlation enforced. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Stripe-bound behind neutral payment adapter. Manifest 1.0.0; Stripe module compatibility and pinned SDK.
- Lifecycle / health / failure / blast radius: EXPERIMENTAL manifest; provider results normalized. Health: Health gate/containment exists but default health source can synthesize ACTIVE. Failure: FAIL CLOSED; uncertain outcomes reconcile; signatures/config fail closed. Blast radius: Stripe attempts/tenant.
- Continuity / state / replacement / requalification / re-entry: No automatic fallback; explicit method switch. STATE-RECONCILIATION REQUIRED. Replacement: PayPal/other adapter is not automatic substitute; must satisfy payment contract. Requalification/re-entry: Recovery and validated restoration tests; controlled re-entry/monitoring declaration incomplete.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. commerce-v1e-stripe tests; provider/PostgreSQL tests; migration 20260823120000; readiness CLOSED.
- Open evidence gaps: Manifest lacks mandatory contract fields; health initial evidence and production evidence provenance are outside repository detail.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0032 — PayPal Payments Adapter

- Primary capability and description: Provides PayPal authorization/capture/reconciliation and postback-verified webhook ingestion.
- Implementation / roadmap / boundary: Complete; V1 closed with parked field evidence; RESOLVED.
- Evidence locations: lib/integrations/paypal/**; app/api/paypal/webhooks/route.ts. Architecture/readiness: paypal-v1f.md. Parent crosswalk: 48, 50, 55.
- Capabilities and dependencies: Provided: Provides PayPal authorization/capture/reconciliation and postback-verified webhook ingestion. Required: Payments, PayPal API/configuration, PostgreSQL. Optional: Checkout/Orders.
- Consumers: Payment Orchestration.
- Authority / persistence / scope / security: Provider evidence only; Commerce owns logical state.  Tenant scope: TENANT manifest and signed correlation. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: PayPal-bound behind neutral adapter. Manifest 1.0.0; sandbox/live isolated configuration.
- Lifecycle / health / failure / blast radius: EXPERIMENTAL manifest; normalized provider states including UNKNOWN. Health: Health gate/containment exists but default source can synthesize ACTIVE. Failure: FAIL CLOSED; unknown requires reconciliation; hostile webhooks rejected. Blast radius: PayPal attempts/tenant.
- Continuity / state / replacement / requalification / re-entry: No automatic failover; explicit switch only. STATE-RECONCILIATION REQUIRED. Replacement: Stripe/other adapter only through explicit qualified selection. Requalification/re-entry: Recovery/concurrency tested; controlled re-entry/monitoring incomplete.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. commerce-v1f-paypal and PostgreSQL tests; readiness says implementation closed and independent-buyer live lifecycle pending.
- Open evidence gaps: Manifest semantics incomplete; external live lifecycle evidence remains parked; health initial evidence issue.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P1 V1 REQUIRED**.

### NRDC-MOD-0033 — Fulfillment Capability

- Primary capability and description: Declared independent fulfillment lifecycle and optional inventory dependency.
- Implementation / roadmap / boundary: Hook; V1 hook / later implementation; RESOLVED.
- Evidence locations: commerceModuleDefinitions; commerce domain state types and fake fulfillment tests only.. Architecture/readiness: commerce-and-custom-shop.md; platform-readiness.md. Parent crosswalk: 20, 29, 48.
- Capabilities and dependencies: Provided: Declared independent fulfillment lifecycle and optional inventory dependency. Required: paid/approved Commerce Order. Optional: Inventory/provider adapter.
- Consumers: Orders and customer status.
- Authority / persistence / scope / security: Planned fulfillment truth distinct from payment/order.  Tenant scope: Planned TENANT. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral design; no adapter implemented. UNVERIFIED.
- Lifecycle / health / failure / blast radius: Types/test fakes only. Health: UNVERIFIED. Failure: Design requires retryable exception state; implementation absent.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED. Replacement: Future provider adapter boundary described. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. commerce domain/transaction tests with fake provider; no production implementation/migration specific to fulfillment.
- Open evidence gaps: No module implementation, manifest, provider, persistence authority or operational evidence.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0034 — Inventory Capability

- Primary capability and description: Declares optional stock/supply capability for catalog/cart validation.
- Implementation / roadmap / boundary: Hook; V1 optional / later; RESOLVED.
- Evidence locations: commerceModuleDefinitions; commerce orchestration optional inventory types. Architecture/readiness: commerce-and-custom-shop.md. Parent crosswalk: 19, 20, 23.
- Capabilities and dependencies: Provided: Declares optional stock/supply capability for catalog/cart validation. Required: Catalog identity; provider/source policy unresolved.
- Consumers: Catalog/Cart/Fulfillment.
- Authority / persistence / scope / security: Planned inventory truth.  Tenant scope: Planned TENANT or deployment-specific; unresolved. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral declaration only. UNVERIFIED.
- Lifecycle / health / failure / blast radius: No implementation. Health: UNVERIFIED. Failure: Cart tests treat POD inventory as optional and supplied inventory as required when present.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED. Replacement: UNVERIFIED. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. commerce-v1b tests and declarative module definition only.
- Open evidence gaps: No source of truth, manifest, persistence, tenant policy or lifecycle.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0035 — FAFO World Public Deployment Projection

- Primary capability and description: Projects verified, consented, published deployment records to sanitized public map data.
- Implementation / roadmap / boundary: Partial; V1 static / V2 automated publishing; RESOLVED.
- Evidence locations: lib/fafo-world/**; app/fafo-world/**. Architecture/readiness: data-and-fafo-world.md; architecture.md. Parent crosswalk: 27, 38.
- Capabilities and dependencies: Provided: Projects verified, consented, published deployment records to sanitized public map data. Required: approved static data. Future: Commerce events, Consent, publishing authority.
- Consumers: FAFO World and Recently Deployed pages.
- Authority / persistence / scope / security: Current static records are bundled public truth; future canonical event/publishing authority absent.  Tenant scope: Public/global; private record type separates sensitive fields. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: MapLibre rendering; repository boundary is provider-neutral. No event/repository version.
- Lifecycle / health / failure / blast radius: Verification/publication/consent states in projection. Health: No freshness/module health. Failure: FAIL CLOSED projection; static map fails independently. Blast radius: deployment marker/map.
- Continuity / state / replacement / requalification / re-entry: Fail-static bundled data. STATELESS. Replacement: PublicDeploymentRepository permits data-source replacement. Requalification/re-entry: No automated requalification/re-entry.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants tests; public routes; no migration.
- Open evidence gaps: No canonical event ingestion/publishing persistence, manifest, health or tenant model.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R2 BOUNDED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0036 — Member Identity and Profile

- Primary capability and description: Defines member eligibility, normalized callsign and private/public profile boundaries.
- Implementation / roadmap / boundary: Foundation; V2 / prerequisite hooks; RESOLVED.
- Evidence locations: lib/domain/member.ts; lib/domain/public-member.ts. Architecture/readiness: authentication-and-members.md; platform-readiness.md. Parent crosswalk: 6, 12, 15, 54.
- Capabilities and dependencies: Provided: Defines member eligibility, normalized callsign and private/public profile boundaries. Required: approved authentication, consent and persistence; absent.
- Consumers: Future Community, accounts, public member locations, Custom Shop attachment.
- Authority / persistence / scope / security: Planned member/profile truth.  Tenant scope: Planned TENANT/customer; current helpers stateless. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Authentication provider-neutral types only. No profile/policy version.
- Lifecycle / health / failure / blast radius: Visibility and validation values only. Health: UNVERIFIED. Failure: Helpers fail closed; full account failure behavior absent.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED/NON-FAILOVERABLE before identity authority. Replacement: Auth provider evaluation exists; no qualified implementation. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants tests; architecture explicitly says authentication/accounts not implemented.
- Open evidence gaps: Authentication, sessions, persistence, manifest, health and recovery absent.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P2 HOOK NOW / AUTOMATE LATER**.

### NRDC-MOD-0037 — Community Recognition

- Primary capability and description: Defines moderated recognition and spotlight eligibility over public member/consent facts.
- Implementation / roadmap / boundary: Foundation; V2; RESOLVED.
- Evidence locations: lib/domain/community.ts; community routes. Architecture/readiness: media-and-operations.md; platform-readiness.md. Parent crosswalk: 44.
- Capabilities and dependencies: Provided: Defines moderated recognition and spotlight eligibility over public member/consent facts. Required: Member Identity, Consent, moderation/persistence; absent.
- Consumers: Future community pages and spotlights.
- Authority / persistence / scope / security: Planned moderation/recognition truth.  Tenant scope: Planned TENANT/community; current helpers global. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. No version.
- Lifecycle / health / failure / blast radius: PENDING/APPROVED/REJECTED/REMOVED. Health: UNVERIFIED. Failure: Eligibility fails closed.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED. Replacement: UNVERIFIED. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants tests; routes are informational/status pages.
- Open evidence gaps: No persistence, admin authorization, manifest, health, recovery or publishing runtime.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P3 LATER**.

### NRDC-MOD-0038 — Media Publishing

- Primary capability and description: Defines curated media content, rights and publication eligibility.
- Implementation / roadmap / boundary: Foundation; V2; RESOLVED.
- Evidence locations: lib/domain/media.ts; app/media/**. Architecture/readiness: media-and-operations.md; architecture.md. Parent crosswalk: 12, 24, 43.
- Capabilities and dependencies: Provided: Defines curated media content, rights and publication eligibility. Required: rights, admin authorization, content persistence; absent.
- Consumers: Future Media routes/homepage placement.
- Authority / persistence / scope / security: Planned media editorial/publication truth; Gallery Publication is separate.  Tenant scope: FAFO/global; tenant model absent. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: External links permitted but no provider module. No content schema version.
- Lifecycle / health / failure / blast radius: DRAFT/IN_REVIEW/PUBLISHED/UNPUBLISHED plus rights states. Health: UNVERIFIED. Failure: Public render fails closed unless active+published+rights approved.
- Continuity / state / replacement / requalification / re-entry: Static curated content only. Replacement: UNVERIFIED. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants; featured-artist static content/provenance; most routes status-only.
- Open evidence gaps: No persistence/editorial service, manifest, health, tenant/admin boundary or recovery.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P3 LATER**.

### NRDC-MOD-0039 — Custom Shop Project Workflow

- Primary capability and description: Defines guest-first inquiry, project/quote/approval lifecycle and separate publication consent.
- Implementation / roadmap / boundary: Foundation; V2 after editor/commerce prerequisites; RESOLVED.
- Evidence locations: lib/domain/custom-shop.ts; app/custom-shop/**. Architecture/readiness: commerce-and-custom-shop.md; platform-readiness.md. Parent crosswalk: 13 exception, 15, 17, 24.
- Capabilities and dependencies: Provided: Defines guest-first inquiry, project/quote/approval lifecycle and separate publication consent. Required: identity/contact verification, secure uploads, Editor, Commerce, audit; absent.
- Consumers: Future Custom Shop service and Gallery publication flow.
- Authority / persistence / scope / security: Planned project/quote/approval truth; not order or Gallery publication authority.  Tenant scope: Planned TENANT/customer. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Provider-neutral. Versioned quotes/terms in types.
- Lifecycle / health / failure / blast radius: INQUIRY through COMPLETED/CANCELLED; publication separate. Health: UNVERIFIED. Failure: Transition helper fails closed.
- Continuity / state / replacement / requalification / re-entry: UNVERIFIED. Replacement: UNVERIFIED. Requalification/re-entry: UNVERIFIED.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. domain-invariants; public routes informational only.
- Open evidence gaps: No persistence, service, secure assets, manifest, health, tenant/auth or recovery.
- Control Plane conformance / severity / priority: **UNVERIFIED**; **P3 LATER**.

### NRDC-MOD-0040 — Public Content Surface

- Primary capability and description: Serves the static public site, truthful status pages, navigation, metadata and route integrity.
- Implementation / roadmap / boundary: Complete; V1; UNRESOLVED.
- Evidence locations: app/** excluding transactional API; app/components/PublicStatusPage.tsx; lib/navigation/public-routes.ts; scripts/check-routes.mjs. Architecture/readiness: architecture.md; platform-readiness.md. Parent crosswalk: 12, 16, 21, 24, 30, 43, 44, 49.
- Capabilities and dependencies: Provided: Serves the static public site, truthful status pages, navigation, metadata and route integrity. Required: bundled content/assets and Next.js. Optional: Storefront and World Map.
- Consumers: Public visitors/search engines.
- Authority / persistence / scope / security: Customer-facing content only; owns no private/domain transactional truth.  Tenant scope: Public/global. Security boundary: Access and disclosure are constrained by the cited contracts; gaps are stated below.
- Provider / compatibility: Framework-bound to Next.js, but content capability has no external provider. Build dependency versions pinned; route/content contract not versioned.
- Lifecycle / health / failure / blast radius: Build-time/static with explicit coming-soon states. Health: Build/route checks only; no production freshness/availability health. Failure: FAIL STATIC/DEGRADED; unavailable areas remain truthful. Blast radius: route/site.
- Continuity / state / replacement / requalification / re-entry: Static artifact can continue without Control Plane. STATELESS. Replacement: Web rendering implementation replaceable if route/content/accessibility contract preserved. Requalification/re-entry: Deployment requalification uses CI/build evidence; runtime re-entry/monitoring unverified.
- Observability / provenance / tests / migrations / readiness: Evidence is the cited typed state, persisted records/events, tests and readiness material; no additional production claim is inferred. public route/accessibility tests, route checker, CI docs; no runtime data migration.
- Open evidence gaps: Boundary with Storefront, FAFO World, Media and Community surfaces may be an organizational shell rather than separate module. Manifest and runtime health absent.
- Control Plane conformance / severity / priority: **RETROFIT REQUIRED — R1 DECLARATIVE**; **P1 V1 REQUIRED**.

## 7. Dependency map

1. Tenant Scope → Authorization/Audit/Consent → Manifest and Composition → Configuration → Health → Events → Ops.
2. Catalog → Storefront and External Purchase; Catalog → Custom Build → Canonical Editor Persistence → Autosave.
3. Gallery Lineage → Rights/Qualification → Storage Ledger → Durable Storage/R2 → Ingestion → Binary Validation → Transformation → Eligibility → Retrieval → Publication → planned Customer Presentation → planned Media Delivery.
4. Catalog + Commerce Ledger → Payment Orchestration → Stripe/PayPal; Orders later feed Fulfillment and Inventory.
5. Member/Consent → Community and public member locations; Commerce/publication events may later feed FAFO World; Media and Custom Shop remain later foundations.
6. Public Content Surface consumes only sanitized/public projections and may fail static without continuous Control Plane availability.

Foundation remediation must precede consumers: Health before Payment/Stripe/PayPal; Manifest/Configuration before registering the wider module set; Tenant/Authorization before dynamic customer/admin modules; Gallery authority modules before Presentation/Delivery; Commerce Ledger before Fulfillment/Inventory.

## 8. Authority map

| Truth domain | Authoritative module | Finding |
| --- | --- | --- |
| Module declarations/composition | Manifest and Composition | Schema incomplete, but no competing runtime authority found. |
| Module configuration | Configuration Registry | Persistence model exists; runtime authority absent. |
| Module health | Module Health and Containment | Single durable owner; unsafe default ACTIVE initialization. |
| Operational cases | Ops Event and Case Management | Single durable owner. |
| Catalog | Catalog Read Model | Current static FAFO data is authoritative; provider purchase links do not become catalog authority. |
| Editor canonical state | Canonical Editor State Persistence | Single durable owner with immutable revisions. |
| Gallery lineage | Gallery Asset Lineage Registry | Single durable owner. |
| Rights/qualification | Gallery Rights and Qualification | Separate from derived eligibility. |
| Storage operation truth | Gallery Storage Operation Ledger | Adapter observations do not become business authority. |
| Binary validity | Gallery Binary Validation | Separate from eligibility/publication. |
| Gallery publication | Gallery Publication Authority | Separate from presentation and byte delivery. |
| Customer presentation | Planned Customer Presentation | Not yet authoritative because unimplemented. |
| Commerce/order/payment | Commerce Ledger and Payment Orchestration | Commerce owns logical facts; Stripe/PayPal own provider evidence only. |
| Public deployment map | FAFO World static repository | Current static truth only; future event/publishing authority absent. |

No implemented duplicate authority was demonstrated. Two potential ambiguity risks are controlled correctly: Gallery Retrieval composes rather than owns facts, and provider adapters normalize evidence without owning Commerce state.

## 9. Tenant and security findings

Strong evidence exists in Gallery, Editor, Commerce, provider webhook, health/configuration and Ops persistence for tenant-qualified keys, cross-tenant denial, default-deny authorization, secret references, webhook verification and minimized events. These areas should be preserved.

Gaps remain at the platform edges: authentication/session identity is absent; static Catalog/Storefront/Public Content are deployment-global rather than formally tenant-declared; Consent/Audit lack general durable repositories; R2 configuration is adapter-local but has no Control Plane qualification/health record; future Member/Community/Media/Custom Shop tenant models are unimplemented.

## 10. Provider-neutrality findings

Payment and Gallery storage architectures correctly place Stripe, PayPal and R2 behind neutral contracts. Provider states are normalized, uncertainty is preserved, and no automatic fallback is inferred. The External Purchase Handoff is the exception: Printify URLs are embedded catalog mappings and have no module manifest, health, reconciliation or transaction-ingestion boundary. This is R2/P1, not evidence for redesign.

## 11. Failure and continuity findings

Gallery and Commerce contain failures at operation/asset/order/provider-attempt scope, preserve immutable evidence, and use CAS/idempotency rather than silent overwrite. Publication withdrawal is terminal. Binary UNKNOWN/UNCERTAIN is never treated as VALID. Payment UNKNOWN requires reconciliation; contained providers refuse economic work.

Control Plane self-resilience is only partial. Static composition and public content can fail static, but last-known-valid configuration, distributed/local enforcement, configuration recovery and controlled re-entry are not implemented generally. The health default is the one demonstrated contract conflict: absence becomes ACTIVE before evidence.

## 12. Evidence gaps

- No full Contract-v1 manifest exists for any module; Stripe/PayPal use the older partial schema.
- No general registry binds canonical NRDC-MOD identities to existing module IDs.
- Production health/freshness evidence is absent for most modules.
- Authentication/session authority and general Audit/Consent persistence are absent.
- Configuration runtime repository/consumer/export behavior is incomplete.
- Requalification, replacement qualification and controlled re-entry are mostly implicit or provider-test-specific.
- Customer Presentation, Media Delivery, Fulfillment and Inventory lack implementation evidence.
- Readiness PASS proves the tested scope, not deployment or full Control Plane conformance.

## 13. Parent #1–55 crosswalk

GM-001 was read directly and supplies 55 unique Parent identities. The per-module register records evidence-supported Parent references. The major relationships are: Control Plane/continuity #46–55; Editor #1–12 and #31–37; Storefront #16–25; Gallery lineage #4/#22 and provider boundary #48; Commerce learning/attribution hooks #14/#20/#27–29; later systems #38–45. Parent classification never created a module candidate by itself.

## 14. Remediation backlog

| Wave/module | Issue and evidence | Severity / priority | Smallest conceptual correction |
| --- | --- | --- | --- |
| Health | Absent health row is created ACTIVE in PrismaModuleHealthRepository.current | R3 / P0 | Introduce evidence-derived UNKNOWN/UNCERTAIN initialization, contract vocabulary mapping, and migrate consumers away from default ACTIVE. |
| Manifest/composition | Manifest schema omits mandatory Contract-v1 semantics | R2 / P1 | Extend one canonical schema and registry; map legacy IDs to proposed permanent IDs. |
| Configuration | Model/port lacks runtime repository and last-known-valid recovery | R2 / P1 | Implement bounded repository/validation and fail-static configuration semantics. |
| Events/Ops | Strong envelopes/cases lack module health/continuity declarations | R2 / P1 | Add manifests, delivery/health evidence and dependency declarations. |
| Tenant/Auth/Audit/Consent | Identity source and durable Audit/Consent authorities incomplete | R1–R2 / P1 | Declare mature kernels; add only the missing trusted identity and durable authority boundaries. |
| Catalog/Storefront/External Purchase/Build | Static/fail-static behavior lacks health/freshness and Printify handoff evidence | R2 / P1 | Register modules, declare global scope, surface freshness/provider health, preserve truthful unavailable states. |
| Editor | Durable canonical persistence is mature; autosave remains unwired | R1 P1 / R2 P2 | Add manifest/health declarations, then wire autosave under existing conflict invariants. |
| Gallery | Mature authority chain lacks manifests and aggregate dependency health | R1–R2 / P1 | Register each resolved capability, declare exact dependencies/blast radius and adapter qualification; do not rewrite state machines. |
| Presentation/Delivery | Planned only | UNVERIFIED / P1–P2 | Implement only under their existing ordered authorization after dependencies conform. |
| Commerce/Payments | Mature state/recovery behavior depends on incomplete health contract | R1–R2 / P1 | Register ledger/payment modules and correct health dependency before provider economic use. |
| Later hooks | Fulfillment, Inventory, Member, Community, Media, Custom Shop | UNVERIFIED / P2–P3 | Preserve hooks; add implementation-specific conformance when each enters its authorized roadmap gate. |

## 15. Preserve list

Preserve without behavioral rewrite: Editor immutable revisions/CAS/idempotent replay; Gallery composite tenant lineage and append-only evidence; storage uncertainty/orphan/reconciliation states; bounded binary validation; transformation resource limits and immutable registration; derived Gallery eligibility; retrieval authority separation; terminal publication withdrawal; Commerce immutable snapshots and independent lifecycles; provider-neutral payment normalization; signed provider webhooks; explicit payment UNKNOWN reconciliation; tenant-scoped Ops/config/health persistence; privacy-minimized events; fail-static public content and truthful unavailable Storefront states.

## 16. Unresolved boundaries

1. **Gallery Transformation Pipeline:** repository evidence supports one end-to-end capability, but recipe registration, execution engine, output storage and derivative registration also have independent states/replaceability. Independent manifests/consumers/health would justify a split.
2. **Commerce Transaction Ledger:** declarative definitions name Cart, Checkout and Orders separately, while implementation/persistence/readiness operate as one tightly coordinated ledger. Runtime manifests and independently deployable consumers would resolve the split.
3. **Public Content Surface:** it may be an organizational shell containing Storefront, FAFO World, Media and Community surfaces rather than a separate platform module. A deployment manifest and independent health/release boundary would resolve it.

## 17. Audit limitations

This was static repository/document evidence analysis. No broad tests ran because no material claim required a non-mutating test beyond existing named evidence. Production, providers and databases were not accessed. Current readiness results were accepted only for their recorded scopes. The protected worktree is uncommitted, so candidate identities describe this exact working state at the observed HEAD plus protected changes. Planned designs are UNVERIFIED.

Files inspected include the Control Plane contract; GM-001 and Gold Master; repository tree; all source/test/migration path inventory; foundation, configuration, scope, event, health and Ops contracts; authorization/audit/consent; catalog/store/editor/Gallery/Commerce/provider/world/domain implementations; Prisma schema and migration inventory; architecture, platform, Commerce, provider, editor, Gallery and build-day readiness records. Large files were searched and sampled by relevant symbols/states; no claim of line-by-line semantic proof beyond cited evidence is made.

## 18. Final recommended dependency order for future remediation

1. Correct Module Health evidence semantics (P0).
2. Extend Manifest/Composition and bind permanent IDs; complete Configuration last-known-valid behavior.
3. Register Tenant Scope, Authorization, Events, Ops, Audit and Consent; close trusted identity/persistence gaps appropriate to V1.
4. Register Catalog, Storefront, External Purchase and Custom Build boundaries.
5. Register Canonical Editor Persistence, then finish bounded Autosave wiring.
6. Register Gallery modules in lineage order: Lineage → Assessments → Storage → Durable Adapter/R2 → Ingestion → Validation → Transformation → Eligibility → Retrieval → Publication.
7. Complete separately authorized Customer Presentation; then prepare/execute Media Delivery.
8. Register Commerce Ledger → Payment Orchestration → Stripe/PayPal after the health correction.
9. Preserve Fulfillment/Inventory/Member/World/Community/Media/Custom Shop hooks until their roadmap gates.
10. Resolve the three boundary questions with actual manifests/deployment ownership, then converge on one permanent standard.

Estimated future implementation magnitude: **LARGE, dependency-ordered program**, dominated by cross-cutting manifest/health/configuration convergence across 40 candidates. Most mature domain modules require preservation plus R1 declarations; the Health correction and bounded runtime instrumentation drive the risk. This estimate is planning only.

No implementation, remediation, schema, migration, test, provider, production, staging, commit or Control Plane contract change was performed by this audit.

