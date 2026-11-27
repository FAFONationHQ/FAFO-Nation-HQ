# ASSET / GALLERY PIPELINE
# CHECKPOINT D
# STORAGE-NEUTRAL REGISTRATION / INGESTION REPORT

Date: 2026-09-07

## 1. Result

CHECKPOINT D PASS. A–C MAJOR PACKAGE remains PASS AND PRESERVED.

## 2. Starting state

Verified repository D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1, branch codex/pre-v1f-canonical-convergence, and HEAD e286eba14d7d515a48dc4bd2845feefd8183c927. The protected dirty worktree contained validated editor work and Asset/Gallery Phase 1A plus Checkpoints A, B, and C.

docs/readiness/asset-gallery-checkpoint-c-and-ac-closure.md ended with A–C MAJOR PACKAGE — PASS and CHECKPOINT D — READY FOR SEPARATE SHIFT. The A, B, and C migrations and implementation were present. No prior Checkpoint D or E implementation existed.

## 3. D architecture

Added GalleryIngestionAttempt as a separate operational record. It preserves tenant, attempt and operation identity, deterministic request fingerprint, retry lineage, explicit state/version, exact candidate asset lineage and metadata, opaque storage reference, provenance, validation outcome, durable failure code, resulting asset linkage, and lifecycle timestamps.

The state machine is compact:

REGISTERED → PROCESSING → COMPLETED
REGISTERED → PROCESSING → FAILED

Repository methods reject terminal reversal, repeated processing, stale versions, and arbitrary terminal rewrites. Retry creates a new REGISTERED attempt with its own attempt and operation identities and a tenant-scoped retryOfAttemptId relation. The failed attempt remains unchanged.

GalleryStorageMetadataPort defines only the future boundary for resolving verified metadata from an opaque storage reference. It has no provider implementation, credentials, bucket, URL, upload, download, or filesystem behavior.

D owns operational ingestion state. A–C remains the authority for asset identity, rights, consent, qualification, compatibility, and editor eligibility.

## 4. Implementation

Created lib/gallery/ingestion.ts with:

- tenant-qualified attempt registration and retrieval
- SHA-256 request fingerprinting over material candidate metadata, exact lineage, opaque storage reference, retry identity, and evidence references
- timestamp-independent deterministic replay
- same-operation changed-request conflict
- explicit processing, completed, and failed transitions
- durable structured failure recording
- linked retry creation without destructive mutation
- storage metadata validation
- exact existing-asset linkage
- new logical asset registration through the shared A–C Gallery primitive
- typed failure normalization

Checkpoint D required atomic use of the existing asset authority. lib/gallery/prisma-repository.ts was minimally refactored to expose registerGalleryAsset for PrismaClient or Prisma TransactionClient. The existing GalleryRepository registerAsset behavior delegates to that same primitive. No competing asset model or duplicate lineage validator was created.

Completion reconstructs the exact candidate GalleryAssetRecord stored by the attempt. If the asset does not exist, completion calls the shared Gallery registration primitive. If it exists, every identity, lineage, metadata, storage reference, provenance, and creation timestamp must match before linkage.

## 5. Transaction / concurrency

Completion loads the tenant-scoped PROCESSING attempt, checks expected version and exact integrity metadata, creates or verifies the logical asset, and advances the attempt to COMPLETED with its resulting asset linkage in one PostgreSQL transaction.

The injected post-asset finalization failure proves rollback removes the planned asset and leaves the attempt PROCESSING. An integrity mismatch leaves no asset and no false completed state.

A gated two-client test races completion against failure from the same PROCESSING version. Exactly one terminal transition wins. The loser receives STALE_STATE or INVALID_TRANSITION. The final version is 2 and state is exactly COMPLETED or FAILED. Asset existence matches the winning terminal result.

The database trigger prevents updates to terminal attempts, deletion of any attempt history, and mutation of request identity fields during non-terminal transitions.

## 6. Tenant safety

All reads, transitions, retries, operation IDs, and asset linkage are tenant-qualified. Tests prove:

- tenant A retrieves and transitions its attempt
- tenant B receives NOT_FOUND for tenant A attempts
- tenant B cannot start, fail, or complete tenant A attempts
- the same operation ID is valid independently in two tenants
- cross-tenant retry linkage returns LINEAGE_INVALID
- a tenant B attempt targeting tenant A lineage cannot complete
- resulting asset linkage uses a tenant-qualified exact asset/master/version foreign key

Foreign-tenant attempt existence and evidence are not disclosed.

## 7. Authority boundary

Successful ingestion creates or links only GalleryAsset and marks GalleryIngestionAttempt COMPLETED.

The focused test proves zero GalleryRightsAssessment rows and zero GalleryQualification rows are created for the resulting asset. The A–C eligibility service then evaluates that successfully ingested asset as not eligible with RIGHTS_MISSING and QUALIFICATION_MISSING.

D creates no compatibility authority, editor eligibility record, production approval, Gallery publication record, storefront availability, or provider approval. Checksum validation and storage availability remain operational evidence only.

## 8. Database

Before mutation:

- current_database() = fafo_foundation_commerce_v1d_test
- current_user = fafo_v1d_test

Created one additive migration:

prisma/migrations/20260907210000_gallery_checkpoint_d_ingestion/migration.sql

It creates GalleryIngestionAttempt, tenant-qualified primary/unique/index keys, tenant-qualified retry and exact resulting-asset foreign keys, and the ingestion-history guard trigger.

SQL inspection found no DROP, destructive ALTER, delete cascade, provider/storage coupling, unsafe global operation uniqueness, or unrelated-table change. A/B/C migrations were not modified.

npx.cmd prisma migrate deploy applied D only to the disposable database. npx.cmd prisma migrate status reports ten migrations and an up-to-date schema. Production was untouched.

## 9. Tests

Focused D command:

npx.cmd vitest run --config vitest.gallery-d-postgres.config.ts

Result: PASS, 1 file and 9/9 tests.

The grouped scenarios cover all thirty required behaviors: registration, exact retrieval, replay and conflict, separate tenant operation spaces, every valid/invalid transition, durable failure, retry history, atomic create/link, rollback, same-checksum identities, tenant isolation, cross-tenant lineage/retry rejection, terminal race correctness, no rights/qualification/eligibility manufacture, and historical retrieval.

Combined D plus A–C/editor command:

npx.cmd vitest run tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs

Result: PASS, 7 files and 79/79 tests.

A–C remains passing, including exact eligibility, historical assessment evidence, immutable version lineage, supersession, two-writer version CAS, same-checksum identity separation, tenant boundaries, and editor persistence.

## 10. Static validation

- npm.cmd run prisma:generate — PASS, Prisma Client 6.19.3.
- npx.cmd prisma validate — PASS.
- disposable database identity query — PASS.
- npx.cmd prisma migrate status — PASS, ten migrations, up to date.
- npx.cmd tsc --noEmit --incremental false — PASS.
- ESLint over all A/B/C/D Gallery sources, tests, and configs — PASS with zero warnings.
- git diff --check — PASS; only pre-existing line-ending notices were emitted.

## 11. Failures / remediation

No behavioral test failure occurred in Checkpoint D.

The implementation deliberately uses the shared Gallery asset-registration primitive inside D's completion transaction. This avoided the unsafe alternative of a second asset creation authority and allowed the rollback test to prove coherent asset/attempt state.

## 12. Worktree preservation

A–C source, reports, tests, and historical migrations remain present. D modified only:

- prisma/schema.prisma
- lib/gallery/prisma-repository.ts

D created:

- lib/gallery/ingestion.ts
- prisma/migrations/20260907210000_gallery_checkpoint_d_ingestion/migration.sql
- tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs
- vitest.gallery-d-postgres.config.ts
- docs/readiness/asset-gallery-checkpoint-d.md

The A migration hash remains 91BBD2FB622FB248BB7D3B4F41ECB4E4102C0409AEE0125A2EF9EE5DC03BF85E. The B migration hash remains C7099022AF6CB4095733A55F42BCB2B806F6E5018642252EA1B2F2E98EEF8DC6. The C migration was not modified.

No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, deployment, or unrelated edit occurred. D remains in the worktree as the authorized safe operational foundation.

## 13. Scope control

Checkpoint E was not started. No real storage adapter, credentials, bucket integration, signed URL, upload, download, binary inspection, decoding, scanning, transformation, resizing, thumbnail, provider, Printify, Gallery UI, viewer, picker, renderer, simulation, production rule, preflight, proof, approval, Commerce, checkout, or deployment work occurred.

## 14. Next continuation point

CHECKPOINT E — READY FOR SEPARATE SHIFT.

E may perform the separately authorized full adversarial A–E closure. It should consume D's storage-neutral attempt boundary and must not add real storage/provider integration unless separately authorized.

## 15. Owner intervention

NONE.

A–C MAJOR PACKAGE — PASS AND PRESERVED
CHECKPOINT D — PASS AND PRESERVED
CHECKPOINT E — READY FOR SEPARATE SHIFT