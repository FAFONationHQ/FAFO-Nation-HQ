# Post-5C Gallery Retrieval / Presentation Preflight

## 1. RESULT

**PASS.** The next safe Medium implementation is a server-side Gallery retrieval/read-model shift. The persisted Gallery foundation is sufficient for truthful internal retrieval without a schema change. Customer-safe presentation, media delivery, and Master Artwork Viewer integration remain separate work because no existing authority lawfully publishes raw Gallery records to customers.

## 2. VERIFIED POST-5C BASELINE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Worktree remains intentionally dirty; no reset, clean, restore, checkout, branch action, migration, test, provider call, production database action, or implementation change occurred in this preflight.
- [Shift 5C closure](asset-gallery-transformation-shift-5c.md) reports 17/17 focused and 174/174 integrated PASS, 21 migrations, zero unexpected protected mismatches, and production untouched.
- The 5C 102-file pre-edit manifest remains comparable: only the two authorized existing-file changes, `lib/gallery/durable-storage.ts` and `prisma/schema.prisma`, differ; no protected file is missing.
- `prisma migrate status` confirms the disposable `fafo_foundation_commerce_v1d_test` schema is current at 21 migrations. Production was not contacted.

## 3. IMPLEMENTED CAPABILITY INVENTORY

| Capability | Existing authoritative surface | Retrieval consequence |
| --- | --- | --- |
| Design, master, version, derivative, asset identity | `GalleryDesign`, `GalleryProductionMaster`, `GalleryMasterVersion`, `GalleryDerivative`, `GalleryAsset`; `lib/gallery/repository.ts` | Tenant-qualified immutable historical identity exists. |
| Current and historical versions | `currentVersion`, immutable version rows, `getCurrentMasterVersion`, `getMasterVersion`, `listMasterVersions` | Exact version retrieval exists; a read model must make current-versus-historical explicit. |
| Asset lineage | `getAssetLineage` in `PrismaGalleryRepository` | Raw server-only lineage includes checksum, storage reference, and provenance. |
| Rights and consent | `GalleryRightsAssessment`, `listRightsAssessments`, `EditorAssetRightsAssessment` | Current editor-reference truth exists; it is not customer publication authority. |
| Compatibility / qualification | `GalleryQualification`, `listQualifications`, `GalleryEligibilityService` | Exact product coverage exists; `QUALIFIED`, `UNKNOWN`, `REVIEW_REQUIRED`, `INCOMPATIBLE`, and `SUPERSEDED` remain distinct. |
| Editor eligibility | `GalleryEligibilityService` and `evaluateEditorAssetReference` | Editor-specific gate remains server-only and cannot become storefront selection. |
| Ingestion and storage truth | `GalleryIngestionAttempt`, `GalleryStorageOperation`, `PrismaGalleryStorageIngestionBridge` | Asset bytes have tenant-bound verified storage provenance. |
| Provider-neutral storage / R2 adapter | `GalleryDurableStorageAdapter` and `CloudflareR2GalleryStorageAdapter` | Neutral core uses opaque references; R2 details remain adapter-local. |
| Binary acquisition / validation | `GalleryDurableStorageBinaryAcquisitionPort`, `GalleryBinaryValidationService` | Existing bounded acquisition is validation infrastructure, not public delivery. |
| Transform / output registration | transformation, execution, output-storage, and `GalleryTransformationDerivativeRegistration` records | Exact transformed derivative lineage is durable and immutable. |
| Supersession / tenant isolation | immutable-history triggers, composite tenant keys, repository authorization | Historical data remains retrievable only by exact identity; cross-tenant composition fails closed. |

## 4. AUTHORITATIVE RETRIEVAL MAP

The current repository exposes `getMasterVersion`, `getCurrentMasterVersion`, `listMasterVersions`, and `getAssetLineage`. It does **not** expose a lawful read-model API for design lookup, master enumeration by design/edition, derivatives by exact master/version, or a cohesive retrieval result.

The next retrieval layer should be a server-only `GalleryRetrievalService` backed by the existing Prisma repository. It should accept a tenant-scoped trusted `GalleryAccess` and exact identifiers, then report:

- design and national-edition identity;
- master identity and whether the selected version is current or historical;
- exact master/version/version reference and lifecycle;
- assets and derivatives belonging to that exact version;
- immutable lineage/provenance references;
- current rights assessments and exact qualification records as existing truth;
- editor eligibility only when requested through the existing eligibility service;
- absent/malformed/cross-tenant identities as non-disclosing failures.

It must not resolve a missing version to current, substitute another derivative, create a derivative from an asset, promote a storage reference to a public URL, or compute new rights, qualification, publication, or availability.

## 5. CUSTOMER-SAFE PRESENTATION MAP

Raw `GalleryAssetRecord` and `GalleryAssetLineageRecord` are not safe Storefront DTOs. They contain opaque internal storage references, checksums, byte counts, and provenance/evidence references. Rights records, qualification records, and eligibility evidence are also operational/admin evidence rather than customer content.

The existing `GalleryRecord` in `lib/store/build.ts` is a separate static UI shape and is intentionally empty. It has no binding to Gallery persistence. Its `PUBLISHED` value cannot be inferred from a stored asset, a valid binary, a registered derivative, a right, or a qualification result.

Future customer projection requires a distinct publication/presentation authority with reviewed customer labels, accessibility text, public/private classification, allowed viewer media rendition, and explicit mapping to exact Gallery identity. Until that authority exists, a projection may expose only internal server truth or a truthful `REVIEW_REQUIRED`/unavailable state. It must not return raw provenance, storage references, adapter keys, receipts, exception details, or qualification internals.

## 6. DISPLAY / DELIVERY BOUNDARY

The durable adapter supports server `head` and bounded `get` by tenant plus opaque storage reference. The R2 adapter derives an internal object key, performs whole-object collection for its current `get`, and exposes no signed URL, temporary access token, streaming response, cache policy, public/private media classification, or image-delivery contract.

Therefore direct R2 URLs, object keys, and browser calls to the storage adapter are out of bounds. A later delivery slice must establish one server-mediated media contract using an opaque immutable media identity, tenant/public authorization, exact MIME and version metadata, bounded streaming or deliberately bounded rendition reads, cache keys scoped by asset/version/rendition/tenant or public visibility, and no provider leakage. Delivery is not part of the retrieval shift.

## 7. MASTER ARTWORK VIEWER CONTRACT

The approved Viewer needs a customer-safe collection of exact masters, each with stable master/version identity, national edition, label, accessibility text, current/historical state, displayable rendition identity, and customer-appropriate compatibility status. It also needs a selected active item and arbitrary-count pagination/navigation support; zoom/full-screen/mobile gestures are client behavior after the data contract exists.

Persisted Gallery data already supplies exact master/version, edition, lineage, assets, derivatives, and qualification facts. It does not supply customer labels, alt text, publication state, displayable media authorization, thumbnail/viewer/full-resolution rendition choices, or a customer-visible compatibility projection. The Viewer must wait for retrieval, publication/presentation authority, and delivery.

## 8. STOREFRONT INTEGRATION SEAM

`CatalogReader` is the current Storefront boundary. `StorePage`, collection pages, `ProductCard`, and product pages consume `StorefrontProduct.image` and catalog publication truth only. The build-gallery route reads the intentionally empty static `galleryRecords` array and truthfully states that no approved Gallery assets are published.

The smallest future seam is an additive Gallery-facing reader consumed by the build-gallery flow after product context is resolved. It should not rewrite catalog products, collection hierarchy, `ProductCard`, or product pages. The approved future hierarchy can remain:

`FAFO Trades → collection → Canada / USA → national series → Viewer → product classifications → product → compatible masters/options`.

No Gallery record should populate that hierarchy until a distinct customer presentation authority maps exact published catalog/product context to exact Gallery identity.

## 9. AUTHORITY / ELIGIBILITY BOUNDARY

Existence, lineage, valid binary, transformed derivative registration, rights, qualification, editor eligibility, presentation publication, Storefront presentation, and Commerce availability remain separate facts. `GalleryEligibilityService` evaluates only `EDITOR_REFERENCE` eligibility against an exact product coverage key; it does not publish an asset or authorize customer selection.

The retrieval shift must preserve raw status and evidence identity. A future projection must convert missing, `UNKNOWN`, `REVIEW_REQUIRED`, `INCOMPATIBLE`, or superseded facts into a truthful unavailable/review-required customer state, never a silent fallback. A derivative remains a derivative even when it is displayable or qualified for an editor context.

## 10. SECURITY / TENANT REVIEW

Required retrieval safeguards are already partly supplied by composite tenant keys, tenant-scoped repository lookups, immutable history, and `custom-shop.operate` access. The retrieval shift must retain exact tenant filtering, input validation, non-disclosing `NOT_FOUND` behavior, explicit current/historical selection, and no arbitrary asset, storage-reference, URL, filesystem, or adapter fetch.

Concrete gaps before customer work are: no public presentation authorization, no customer access model, no safe delivery endpoint, no public/private media distinction, no cache isolation policy, and no curated redaction boundary. These are not solved by exposing Prisma objects or the existing storage adapter.

## 11. PERFORMANCE / RESOURCE REVIEW

Retrieval should paginate masters/assets and select only fields needed by each internal caller. It should avoid loading binary bytes, provenance JSON, or assessment history unless explicitly requested by a trusted server caller. Arbitrary master count requires deterministic ordering and cursor/limit semantics.

The current R2 `get` collects an object into memory and is suitable for bounded validation, not unrestricted artwork viewing. Viewer thumbnails, viewer-sized assets, full-resolution policy, streaming, cache headers, mobile bandwidth, and repeated zoom behavior require a later delivery/rendition design. Existing transformation machinery can create verified derivatives, but it does not choose or publish viewer renditions.

## 12. DATABASE / MIGRATION REQUIREMENT

**Retrieval shift: no migration required.** The existing normalized Gallery tables and immutable relations contain the necessary factual data. Add repository read methods and a server-only read-model service only.

**Customer presentation/delivery: migration likely required later.** The current schema has no authoritative customer presentation/publication row, label, accessibility text, public/private visibility, rendition role, or display policy. Do not add such a model during the retrieval shift.

## 13. TEST HARNESS MAP

Create one focused PostgreSQL suite and config, for example:

- `tests/unit/gallery-retrieval.postgres.integration.test.mjs`
- `vitest.gallery-retrieval-postgres.config.ts`

Required cases: tenant isolation; malformed identity; exact design/edition/master/version retrieval; current versus explicitly historical version; superseded history; exact derivative and asset lineage; rights and qualification truth without recalculation; eligibility only through the existing service; absent records; arbitrary master counts/pagination; no silent substitution; and proof that returned DTOs omit storage references, receipts, adapter/provider information, and internal evidence unless an explicitly server-internal result requests them.

The integrated command must append the new focused file to the current 15-file, 174-test command recorded in the 5C preflight. The resulting count must be measured after implementation; do not preserve 174 by replacing coverage. Storefront regression should retain `tests/unit/store-build.test.mjs` and add a narrow build-gallery placeholder-preservation test if the retrieval module is imported anywhere near Storefront code.

## 14. COMMAND DEFECT SCRUB

**17 material corrections found:**

1. There is no existing `GalleryRetrievalService` or presentation reader to extend.
2. There is no design lookup or master-list-by-design repository method.
3. There is no derivative-list-by-exact-master/version repository method.
4. Current-version lookup is not an implicit historical fallback API.
5. `getAssetLineage` returns raw storage and provenance fields and is server-only.
6. Existing rights state is limited to `EDITOR_REFERENCE`; it is not customer publication permission.
7. Qualification and editor eligibility do not establish Storefront availability.
8. `galleryRecords` is empty static UI data, not persisted Gallery truth.
9. `GalleryRecord.publicationState` cannot be inferred from any current Gallery table.
10. Catalog ports contain product images but no Gallery identity, media, or Viewer contract.
11. The build-gallery route is a truthful placeholder, not a retrieval consumer.
12. The durable adapter is server storage I/O, not a browser delivery API.
13. The R2 adapter's object-key construction and SDK response types must remain private.
14. No signed URL, streaming response, cache policy, or public/private asset policy exists.
15. No customer labels, alt text, thumbnail/viewer/full-resolution rendition fields exist.
16. A retrieval-only shift needs no Prisma migration; a presentation model would be a later additive decision.
17. The correct regression starts from the existing 15-file 174/174 command, then adds coverage rather than replacing it.

## 15. NEXT-SHIFT SAFE-LANDING DECISION

**GALLERY RETRIEVAL SHIFT — READY**

Starting state: all Gallery A-E, Storage 1-2, Binary Validation 3, Transformation 4, 5A, 5B, and 5C are closed; migration baseline is 21; current integrated evidence is 174/174 PASS.

Objective: add one tenant-scoped server-only read model that composes existing factual persistence into exact design/edition/master/version/derivative/asset/lineage/rights/qualification/eligibility retrieval results. Make current versus historical explicit and paginate arbitrary master/asset sets. No schema change, migration, provider call, media retrieval, public DTO, Viewer component, catalog mutation, or Storefront route change.

Likely files: `lib/gallery/repository.ts`, `lib/gallery/prisma-repository.ts`, a new `lib/gallery/retrieval.ts`, one focused PostgreSQL suite/config, and a readiness report. Existing `GalleryEligibilityService` may be called, not duplicated. The adversarial focus is tenant crossover, exact identity, historical selection, no silent substitution, raw-field redaction, missing records, repeated reads, and no conversion of existing/qualified/editor-eligible into customer-published.

Stop after a tested internal read-model and its report. Customer-safe presentation publication, media delivery, Viewer integration, catalog integration, Storefront changes, qualification changes, and Commerce remain out of scope.

## 16. OWNER DECISIONS

**None are needed to begin the retrieval shift.** The later customer-presentation/publication authority and public/private media policy are owner-controlled work because no current authority defines when a Gallery asset may be shown to customers or which rendition may be delivered. They are not reopened decisions for 5C or its predecessors.

## 17. EXACT SOL MEDIUM STARTING POINT

Start with `lib/gallery/repository.ts`, `lib/gallery/prisma-repository.ts`, `lib/gallery/eligibility-service.ts`, `prisma/schema.prisma`, and the current 5C integrated command. First prove the current repository reads and schema relations, then add only the missing read methods and a server-only retrieval façade. Reuse `GalleryAccess`, existing immutable identity types, `GalleryEligibilityService`, and Prisma tenant composites. Keep `storageReference`, receipts, adapter keys, checksums, byte counts, provenance JSON, rights evidence, and qualification internals out of the external result shape.

POST-5C GALLERY READINESS PREFLIGHT — PASS

CURRENT INTEGRATED BASELINE — 174/174 PASS

CURRENT MIGRATION BASELINE — 21

5C — PASS AND PRESERVED

NEXT IMPLEMENTATION — GALLERY RETRIEVAL SHIFT — READY

SAFE LANDING — PASS

COMMAND DEFECT SCRUB — 17

OWNER INTERVENTION — NONE
