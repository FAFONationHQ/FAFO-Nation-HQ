# Asset / Gallery Retrieval Shift Closure

## 1. RESULT

**PASS.** The repository now has a tenant-scoped, server-only Gallery retrieval façade that reports exact persisted design, national-edition, master, version, derivative, lineage, rights, qualification, and editor-eligibility truth. It performs no mutations and establishes no customer publication, media delivery, Storefront, or Commerce authority.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Shift 5C closure and post-5C retrieval/presentation preflight were present and reported PASS.
- Authoritative prior evidence: 174/174 integrated PASS, 21 disposable migrations, 102-file 5C protected manifest, zero unexpected mismatches, production database untouched, and no production deployment.
- A fresh pre-edit retrieval-shift manifest captured all 108 current dirty/untracked files, including the completed 5C additions and post-5C preflight.
- Current disposable database identity remained `fafo_foundation_commerce_v1d_test`; `prisma migrate status` reported 21 migrations and an up-to-date schema.

## 3. FILES CREATED/MODIFIED

Created:

- `lib/gallery/retrieval.ts`
- `tests/unit/gallery-retrieval.postgres.integration.test.mjs`
- `vitest.gallery-retrieval-postgres.config.ts`
- `docs/readiness/asset-gallery-retrieval-shift.md`

No existing file, schema, migration, package, Storefront, Commerce, or Editor implementation was modified.

## 4. RETRIEVAL FACADE

`GalleryRetrievalService` is a trusted-server façade over the existing Prisma Gallery persistence and `GalleryRepository`. It provides:

- exact design retrieval;
- exact design plus national-edition master retrieval;
- exact master retrieval;
- explicit current or exact-version retrieval;
- bounded derivatives for an exact master/version;
- exact derivative retrieval with its assets and optional 5C transformation-registration provenance;
- exact asset lineage, current editor-reference rights, product-specific qualification, and existing editor-eligibility evaluation.

Every result is observational. The façade contains no create, update, repair, transition, registration, storage-read, or provider-call path.

## 5. TENANT / IDENTITY CONTRACT

All database predicates include the caller's tenant. Authorization requires the existing `custom-shop.operate` permission and valid tenant/subject identifiers. Design, edition, master, version, derivative, asset, and cursor identifiers use the canonical Gallery identifier grammar.

Valid identifiers belonging to another tenant resolve as `NOT_FOUND`; malformed identifiers return `INVALID_REQUEST`; missing local identities return `NOT_FOUND`. The façade accepts no URL, filename, storage reference, provider key, object key, or caller-supplied lineage as lookup authority.

## 6. DESIGN / EDITION RETRIEVAL

`getDesign` returns one tenant-qualified design identity. `getDesignEdition` requires an exact national-edition ID and returns only masters that belong to that design and edition. A missing design or an edition with no matching master returns `NOT_FOUND`; another edition is never substituted.

Master collections are ordered by canonical master ID and paginated with a validated exclusive `afterId` cursor.

## 7. MASTER / VERSION RETRIEVAL

`getMaster` returns exact persisted master identity, design, national edition, current-version pointer, and creation time. `getMasterVersion` requires a discriminated `CURRENT` or `EXACT` selection.

`CURRENT` resolves only the persisted current pointer and requires its referenced version to remain `ACTIVE`. `EXACT` retrieves only the requested positive version number and returns `NOT_FOUND` when absent. Runtime-invalid discriminants and version values return `INVALID_REQUEST` before a database query.

## 8. CURRENT / HISTORICAL SEMANTICS

Every retrieved master-version view includes `temporalStatus: CURRENT | HISTORICAL` alongside the persisted `ACTIVE | SUPERSEDED` lifecycle. Exact version 1 remains historical and superseded after the master advances to version 2. An absent exact historical request never falls back to version 2 or to any current pointer.

Exact derivative retrieval derives its temporal status only by comparing its immutable parent version to the master's persisted current pointer. Historical provenance and assets remain present.

## 9. DERIVATIVE RETRIEVAL

`listDerivatives` first proves the exact tenant/master/version exists, then returns only derivatives on that immutable lineage. Results are ordered by derivative ID and bounded to 1-100 records per page.

`getDerivative` returns the exact design, master, version, temporal status, derivative, bounded derivative assets, and—when the derivative was registered through 5C—the immutable transformation registration. An ordinary derivative has no fabricated transformation registration.

Derivative existence does not become qualification, eligibility, customer selection, or publication.

## 10. LINEAGE / PROVENANCE

The façade maps immutable database relations rather than rebuilding ancestry from mutable current state. A 5C derivative retains source asset ID, transformation execution ID, output storage/ingestion/validation IDs, exact checksum, MIME, byte size, opaque storage reference, evidence reference, and registration time.

Asset authority retrieval reuses `getAssetLineage`; derivative/master/version identity remains exact. No visual, checksum, filename, or provider-key deduplication occurs.

## 11. RIGHTS / QUALIFICATION / ELIGIBILITY TRUTH

Asset authority retrieval returns the latest persisted `EDITOR_REFERENCE` rights assessment and only the qualification matching the exact existing coverage key for the requested product. It invokes the existing `GalleryEligibilityService` rather than creating another eligibility evaluator.

Tests prove `ALLOWED` rights plus `UNKNOWN` qualification remains `REVIEW_REQUIRED` and ineligible. Missing rights and qualification on a superseded derivative remain absent and fail closed. The result separately states that publication, Storefront availability, and Commerce availability are `NOT_ESTABLISHED_BY_RETRIEVAL`.

## 12. SERVER-ONLY SAFETY

The façade exports internal domain results for trusted server consumers only. It creates no route, public DTO, signed/public URL, delivery token, media stream, CDN contract, cache policy, or customer endpoint. Internal opaque storage references appear only as persisted lineage/provenance on exact trusted-server derivative reads.

The source imports no Cloudflare/R2 adapter, AWS SDK, provider response type, credential, bucket, or provider object-key constructor. There is no lookup by storage reference and no arbitrary storage access method.

## 13. QUERY BOUNDS / ORDERING

Master, derivative, and derivative-asset collections use deterministic ID-ascending order, exclusive ID cursors, a default limit of 25, and a hard maximum of 100. Invalid limits/cursors fail before querying. Queries use tenant and exact lineage predicates and fetch one extra row only to calculate `nextAfterId`.

Design/master/version/derivative lookups use exact unique keys. Rights and product-specific qualification each select one latest row using deterministic `createdAt DESC, id DESC` ordering. No binary bytes are loaded.

## 14. SECURITY / TENANT ISOLATION

Focused attacks proved wrong-tenant reads, foreign valid IDs, malformed path-like identities, missing identities, wrong editions, missing versions, and absent derivatives fail closed. Tenant-qualified Prisma relations prevent cross-tenant joins. Exact-version and derivative predicates prevent lineage substitution.

Repeated reads are byte-for-byte deterministic and leave counts for designs, masters, derivatives, assets, rights, and qualifications unchanged. Provider-neutral scans found no provider or SDK leakage.

## 15. ADVERSARIAL DEFECTS FOUND/FIXED

One implementation defect was found before closure: the first `getMasterVersion` guard trusted the TypeScript discriminated union at runtime. A JavaScript caller could submit an unknown selection kind and reach Prisma with an undefined version, producing `DATABASE_FAILURE`. The guard now explicitly accepts only `CURRENT` or `EXACT`; the adversarial case returns `INVALID_REQUEST`.

The test pass also attacked current-for-historical fallback, superseded confusion, edition substitution, duplicate-master collapse, derivative provenance fabrication, authority inflation, cross-tenant identity reuse, arbitrary storage lookup, provider leakage, unbounded page sizes, and observational mutation.

## 16. FOCUSED TESTS

Command:

`npx.cmd vitest run --config vitest.gallery-retrieval-postgres.config.ts`

Result: **15/15 PASS** in one test file.

## 17. INTEGRATED REGRESSION

The new retrieval suite was prepended to the exact prior 15-file regression through Shift 5C, 5B, 5A, Shift 4, Binary Validation 3, Storage 1-2, A-E, and Editor asset/domain/persistence foundations.

Result: **16 files, 189/189 PASS**. The 15 retrieval tests add to the preserved 174-test baseline; no prior test was removed or replaced.

## 18. STATIC / PACKAGE / MIGRATION CHECKS

- TypeScript `--noEmit --incremental false`: PASS.
- ESLint over the new retrieval source, test, and config: PASS.
- Prisma validate: PASS.
- Prisma migrate status: PASS; 21 migrations, disposable schema up to date.
- `npm.cmd ci --dry-run --ignore-scripts`: PASS; package/lockfile consistent.
- `git diff --check`: PASS; only pre-existing line-ending notices were emitted.
- No Prisma generation was required because schema and generated types were unchanged.

## 19. PROTECTED-WORKTREE AUDIT

The fresh 108-file pre-edit retrieval manifest was rehashed after implementation. All 108 protected files remain byte-identical and present. The four retrieval-shift files are additive. The earlier 102-file 5C manifest remains consistent with its two authorized 5C existing-file changes and zero unexpected mismatches.

## 20. PRODUCTION DB STATUS

**UNTOUCHED.** Only the identity-guarded disposable PostgreSQL database was used for retrieval tests. No production credential, provider resource, or deployment target was accessed.

## 21. SCOPE NOT ENTERED

No Storefront UI, Gallery UI, Master Artwork Viewer, customer publication projection, public/private media policy, signed/public URL, image delivery/streaming route, thumbnail/carousel, label/accessibility copy, catalog mutation, Commerce change, checkout, rights grant, qualification grant, eligibility grant, provider production submission, Printify submission, production migration, or deployment was entered.

## 22. INTERRUPTION / RESUME STATUS

**COMPLETE.** There is no unfinished retrieval boundary. If later work is interrupted, the authoritative starting point is this closed 189/189 retrieval checkpoint; no retrieval stage needs reconstruction.

## 23. NEXT SAFE DEPENDENCY

The next safe dependency is a separately authorized **customer-safe Gallery presentation-authority shift**. It must define reviewed customer labels, accessibility text, explicit publication/presentation state, public/private classification, and the exact rendition identity that may be shown—without exposing storage/provider internals or converting Gallery/editor qualification into publication.

Provider-neutral media delivery and the Master Artwork Viewer follow that authority; neither should precede it.

## 24. OWNER DECISIONS REMAINING

None are required to close this retrieval shift. The later presentation/publication criteria, public/private media policy, rendition policy, and customer-visible metadata remain owner-controlled decisions for their separately authorized phase.

GALLERY RETRIEVAL SHIFT — PASS

SERVER-SIDE RETRIEVAL FACADE — COMPLETE

TENANT ISOLATION — PASS

EXACT IDENTITY RETRIEVAL — COMPLETE

CURRENT/HISTORICAL SEMANTICS — COMPLETE

DERIVATIVE RETRIEVAL — COMPLETE

LINEAGE / PROVENANCE — PRESERVED

RIGHTS / QUALIFICATION / ELIGIBILITY TRUTH — PRESERVED

PROVIDER-NEUTRAL BOUNDARY — PRESERVED

FOCUSED TESTS — 15/15 PASS

INTEGRATED REGRESSION — 189/189 PASS

CURRENT MIGRATION COUNT — 21

PROTECTED-WORKTREE AUDIT — PASS

TRANSFORMATION SHIFT 5C — PASS AND PRESERVED

PRODUCTION DATABASE — UNTOUCHED

PRODUCTION DEPLOYMENT — NOT PERFORMED

INTERRUPTION STATUS — COMPLETE

OWNER INTERVENTION — NONE
