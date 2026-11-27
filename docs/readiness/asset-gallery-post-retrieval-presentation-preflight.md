# Post-Retrieval Gallery Presentation Preflight

## 1. RESULT

**PASS — SPLIT REQUIRED.** The smallest coherent next implementation is a durable, tenant-scoped **Customer Publication Authority Foundation**. It must persist an explicit customer-publication decision for one exact Gallery rendition identity, default to non-public, and expose no customer read model, URL, bytes, route, Storefront integration, or Viewer UI.

Customer-safe projection, public/private delivery policy enforcement, provider-neutral delivery, and the Master Artwork Viewer must remain subsequent shifts. Combining them would make a raw retrieved asset visible before durable customer authority and reviewed customer metadata exist.

## 2. VERIFIED CURRENT BASELINE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- The protected worktree is intentionally dirty and contains the closed Gallery work; it was not reset, cleaned, restored, checked out, stashed, committed, or otherwise altered by this preflight.
- The Retrieval closure records 15/15 focused tests, 189/189 integrated tests, 21 disposable migrations, and a 108-file protected baseline with production untouched.
- Direct inspection confirms that the Gallery Prisma models persist tenant-qualified immutable lineage and internal asset evidence, but no customer publication, customer presentation metadata, visibility classification, approved rendition, or media-access authority.

## 3. RETRIEVAL CAPABILITIES NOW AVAILABLE

`GalleryRetrievalService` provides trusted-server, tenant-scoped exact reads for designs, editions, masters, current or historical versions, derivatives, assets, immutable lineage, 5C transformation provenance, editor-reference rights, product qualification, and existing editor eligibility. It is bounded and observational.

It deliberately states that publication, Storefront availability, and Commerce availability are `NOT_ESTABLISHED_BY_RETRIEVAL`. It imports neither the Cloudflare/R2 adapter nor a provider SDK, exposes no route or public DTO, and cannot retrieve by arbitrary storage reference.

## 4. REMAINING CUSTOMER-PRESENTATION BLOCKERS

1. No durable authority says that a specific tenant-qualified asset/rendition may be customer-visible.
2. No durable curated label, ordering, alt text, caption, or presentation status exists.
3. No public/private classification or policy binds an approved rendition to delivery eligibility.
4. No customer-safe projection separates safe display fields from internal lineage, checksums, provenance, operation IDs, and opaque storage references.
5. No provider-neutral delivery contract, response policy, or Viewer integration exists.

## 5. DEPENDENCY ORDER

1. Customer Publication Authority Foundation.
2. Customer Presentation Projection, including curated display metadata and accessibility validation.
3. Public/private delivery policy and provider-neutral media delivery contract.
4. Customer-safe retrieval endpoint/read model and Master Artwork Viewer/Storefront integration.

The first slice may record an explicit visibility classification, but it must not make that classification consumable by a customer path. That keeps the authority record durable while avoiding premature delivery semantics.

## 6. RECOMMENDED NEXT IMPLEMENTATION

**SPLIT REQUIRED — implement Customer Publication Authority Foundation only.**

Add a Gallery-owned, tenant-scoped persisted authority record tied by foreign keys to one exact asset and immutable master/version lineage. Its conservative lifecycle must begin non-public. A caller must use existing tenant authorization and an explicit operation identity to create or replay the authority decision. The service must return exact outcome codes and never infer authority from existence, `PRESENTATION_ASSET` role, editor rights, editor qualification, derivative registration, current-version status, or `lib/store/build.ts`'s static `GalleryRecord` type.

The foundation can store the selected rendition identity and an explicit decision state only. Customer title, alt text, caption, ordering, and audience-safe projection belong to the next projection slice, where their validation can be tested as a complete contract.

## 7. EXACT IN-SCOPE WORK

- A Gallery publication-authority domain contract, repository/service, and tenant-scoped persistence model.
- Migration with restrictive foreign keys to the exact asset and immutable master-version lineage, plus uniqueness/idempotency constraints suitable for replay-safe owner decisions.
- Explicit non-public default and explicit state transition semantics; no implicit publication.
- Server-only focused PostgreSQL integration tests and a dedicated Vitest configuration.
- A closure/readiness report, protected-manifest comparison, and disposable-database validation.

## 8. EXACT OUT-OF-SCOPE WORK

- Customer-safe projection, labels, captions, alt text, ordering, search, filtering, and accessibility UI.
- Any public URL, signed URL, token, byte stream, cache policy, CDN integration, or R2 call.
- Master Artwork Viewer, Gallery UI, Storefront route changes, static `galleryRecords` changes, catalog changes, Editor changes, Commerce changes, and checkout.
- Changes to editor rights, qualification, eligibility, ingestion, validation, transformation, durable storage, or completed Gallery work.
- Production database access, deployment, credentials, provider configuration, commit, reset, clean, stash, or unrelated protected-work changes.

## 9. EXISTING REUSE POINTS

- `lib/gallery/repository.ts` supplies Gallery access identity, canonical Gallery records, structural validation patterns, and tenant-qualified repository conventions.
- `lib/gallery/retrieval.ts` supplies exact lineage lookup, existing authorization conventions, bounded failure-result style, and proof that retrieval alone establishes no publication.
- Existing Gallery migrations and the A–5C test suites provide operation-ID, request-fingerprint, immutable-lineage, PostgreSQL, and adversarial-test patterns.
- `GalleryAsset`, `GalleryDerivative`, and `GalleryMasterVersion` provide the foreign-key anchors. `lib/store/build.ts` is evidence only that its empty static records are not durable Gallery authority.

## 10. AUTHORITY / PUBLICATION BOUNDARY

Gallery-owned persisted publication authority must own the statement: **this exact tenant, master version, and asset/rendition have an explicit customer-publication decision**. A durable explicit record, controlled transition, and tenant authorization must establish it.

No existing authority can substitute: `EDITOR_REFERENCE` rights govern editor reference; qualification and eligibility govern product/editor suitability; derivative registration proves durable transformation output; storage receipts prove storage truth. None grants customer publication.

## 11. CUSTOMER-SAFE PROJECTION BOUNDARY

Trusted server retrieval may return internal lineage, storage references, checksums, receipts, evidence, and operation identifiers. A later projection must accept only an explicitly published authority record and map it to a narrow customer DTO containing only reviewed presentation fields and a presentation identity.

That projection must never serialize tenant IDs, storage references, adapter keys, bucket/object keys, raw provenance, validation evidence, operation IDs, rights assessments, qualification details, or internal failure details. It must fail closed for missing, withdrawn, foreign-tenant, historical-unapproved, or incomplete presentation records.

## 12. MEDIA DELIVERY DEPENDENCY

Delivery requires a contract later, not implementation now. The authority foundation must identify the exact approved rendition without defining how bytes are obtained. The later delivery contract can require a customer-safe projection and explicit visibility policy before it permits a bounded response.

`GalleryDurableStorageAdapter` is internal infrastructure with `head`, `get`, `put`, and `delete`; its bounded binary acquisition port is validation infrastructure, not a public-media interface. Reusing it directly for customer delivery would collapse the required security boundary.

## 13. PROVIDER-NEUTRALITY RISKS

The Cloudflare/R2 key, configuration, endpoint, S3 client, bucket, and object-key behavior remain confined to `lib/gallery/cloudflare-r2-storage-adapter.ts`. The new authority contract must use only Gallery identities and opaque rendition identity; it must not persist, accept, or expose R2 adapter keys, bucket names, endpoints, credentials, object keys, or provider response types.

## 14. TENANT / SECURITY RISKS

Publication must fail closed for a valid foreign tenant asset, mismatched master/version/asset lineage, malformed identity, absent asset, replay with changed input, stale or superseded source, duplicate decision, unauthorized subject, and a customer request with no later safe projection. Storage-reference lookup must remain impossible. Retrieval success must never imply customer access.

## 15. ACCESSIBILITY REQUIREMENTS

The foundation must reserve no synthetic title or alt text. The next customer-presentation projection must require reviewed meaningful accessible text, define decorative-image handling explicitly, preserve locale/character constraints if introduced, and reject presentation-ready state when required accessible metadata is absent. Viewer/UI work must not begin before that contract is testable.

## 16. MIGRATION REQUIREMENT

**YES.** Current Gallery persistence lacks any publication-authority relation or immutable approved-rendition record. A migration is genuinely required for durable authority. It must be additive, ordered after migration 21, run only against the identity-guarded disposable database during validation, and add no production migration action.

## 17. TEST HARNESS

Use a dedicated PostgreSQL Vitest integration suite modeled on `vitest.gallery-retrieval-postgres.config.ts`, with the established disposable `COMMERCE_TEST_DATABASE` guard. Add the focused suite to the existing 16-file, 189-test integrated Gallery regression rather than replacing any prior test. Validate Prisma, TypeScript, affected-file ESLint, package/lock consistency, migration status, `git diff --check`, and the protected-worktree manifest after implementation.

## 18. ADVERSARIAL TEST PLAN

- An asset merely exists, is retrievable, has `PRESENTATION_ASSET` role, or has an R2-backed storage receipt: it remains non-public.
- Editor rights `ALLOWED`, qualification `QUALIFIED`, and editor eligibility do not publish an asset.
- Valid foreign-tenant IDs, lineage substitution, derivative/asset mismatch, historical/current substitution, and malformed IDs fail closed.
- First request, exact replay, changed-input replay, duplicate request, unauthorized request, and concurrent requests preserve one authoritative result without silent merge or overwrite.
- Missing/withdrawn/non-public authority yields no customer-safe output; no storage adapter/provider call occurs.
- Persistence relation rejects an asset whose tenant/master/version does not match the authority record.
- Provider-neutral source scans reject Cloudflare, R2, S3, bucket, endpoint, key, and storage-reference leakage above the adapter boundary.
- The integrated suite preserves all 189 current tests and database counts outside the authority records remain unchanged.

## 19. EXPECTED SAFE-LANDING SIZE

**BOUNDED.** A narrowly scoped schema/repository/service/test/report shift is plausibly comparable to the completed Gallery Retrieval shift, provided it stops before presentation metadata, projection, delivery, and UI. Scope becomes large if it attempts to define customer labels/accessibility, public delivery, Viewer UI, or Storefront behavior in the same change.

## 20. COMMAND DEFECT SCRUB

**18 concrete corrections identified.**

1. Target the linked storefront worktree, not the primary repository.
2. Require branch `codex/pre-v1f-canonical-convergence` and HEAD `e286eba14d7d515a48dc4bd2845feefd8183c927` before editing.
3. Preserve the intentionally dirty worktree; do not reconstruct Gallery shifts.
4. Start from 189/189 integrated tests across 16 files, not the former 174/174 or 157/157 baselines.
5. Start from 21 migrations, not 20.
6. Treat the 108-file manifest as the protected baseline; refresh it before the authorized slice.
7. Add a migration after migration 21; do not rewrite prior migration history.
8. Use only the disposable identity-guarded database; production remains untouched.
9. Do not treat `galleryRecords` or `GalleryRecord.publicationState` as persisted publication authority.
10. Do not promote `EDITOR_REFERENCE` rights, qualification, or editor eligibility into customer publication.
11. Do not promote a derivative, transformation registration, storage receipt, or `PRESENTATION_ASSET` role into publication.
12. Do not use retrieval output as a public DTO or lookup by storage reference.
13. Do not add a URL, token, stream, CDN/cache behavior, or direct media delivery.
14. Do not import Cloudflare/R2/S3 details outside the provider adapter.
15. Require tenant and exact master/version/asset lineage predicates on every authority read/write.
16. Require replay-safe operation identity; expected version alone is insufficient for response-loss-safe decisions.
17. Do not create accessibility labels or UI placeholders as synthetic evidence of reviewed metadata.
18. Do not touch Storefront, Commerce, Editor, deployment, provider credentials, or completed Gallery code.

## 21. OWNER INTERVENTION

**NONE for the bounded foundation.** The foundation can persist conservative non-public authority without deciding customer copy or delivery. Before the later projection/delivery shift, the owner must approve presentation-policy details: who may transition publication state, required customer metadata, audience/public-private rules, rendition-selection rules, withdrawal behavior, and any localization policy.

## 22. EXACT MEDIUM HANDOFF

Implement only `Customer Publication Authority Foundation` in the linked storefront worktree at the verified branch and HEAD. First capture a fresh protected manifest. Add an additive migration after the current 21 migrations for a tenant-scoped Gallery-owned authority record anchored to one exact asset and immutable master/version. Create a server-only domain/repository/service contract using existing Gallery access authorization and a stable operation identity/request fingerprint. Default every record to non-public and fail closed; an existing/retrievable asset, editor rights/qualification/eligibility, derivative, storage receipt, or static `galleryRecords` entry must never establish publication. Add a dedicated PostgreSQL adversarial suite and include it in the preserved 16-file/189-test regression. Do not add customer projection fields, delivery, R2 calls/imports, URLs, Viewer/Storefront/Commerce/Editor changes, production access, deployment, commit, reset, clean, stash, or unrelated protected-work edits. Finish with the required static/package/migration/diff checks, protected manifest comparison, and a closure report.

POST-RETRIEVAL PRESENTATION PREFLIGHT — PASS

CURRENT INTEGRATED BASELINE — 189/189 PASS

CURRENT MIGRATION BASELINE — 21

GALLERY RETRIEVAL — PASS AND PRESERVED

NEXT IMPLEMENTATION — SPLIT REQUIRED: Customer Publication Authority Foundation only

EXPECTED SHIFT SIZE — BOUNDED

MIGRATION EXPECTED — YES

SAFE LANDING — SPLIT

COMMAND DEFECT SCRUB — 18

OWNER INTERVENTION — NONE
