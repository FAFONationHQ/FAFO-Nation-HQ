# ASSET / GALLERY PIPELINE
# A–C MAJOR PACKAGE — CONTINUATION SHIFT 2
# CHECKPOINT B REPORT

Date: 2026-09-07

## 1. Result

CHECKPOINT B PASS. Checkpoint A remains PASS / PRESERVED. The A–C package remains PARTIAL / IN PROGRESS.

## 2. Starting state

Verified D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1, branch codex/pre-v1f-canonical-convergence, and HEAD e286eba14d7d515a48dc4bd2845feefd8183c927. The protected dirty state contained the validated editor work, Asset/Gallery Phase 1A, and Checkpoint A. docs/readiness/asset-gallery-checkpoint-a.md ended in CHECKPOINT A — PASS AND PRESERVED; its schema, contract, migration, and structural tests were present. No Checkpoint C, D, or E implementation was present.

## 3. Implementation

Created lib/gallery/prisma-repository.ts as the Prisma-backed Gallery persistence authority. It implements tenant-qualified design and production-master registration; initial and next immutable version creation; current pointer advancement; supersession; exact/current/history reads; derivative registration; logical-asset registration; and exact asset-lineage reconstruction.

The repository authorizes custom-shop.operate before lookup. It normalizes persistence outcomes to the small Gallery vocabulary: NOT_FOUND, FORBIDDEN, STALE_VERSION, INVALID_STATE, INVALID_LINEAGE, DUPLICATE_IDENTITY, and DATABASE_FAILURE.

Checkpoint B exposed one insufficiency in the A contract: a numeric replacement version alone could not atomically create and activate the replacement. lib/gallery/repository.ts now accepts the complete replacement version record for supersedeMasterVersion and exposes deterministic history and asset-lineage reads. This is the smallest correction needed for B; the historical A migration was not changed.

Rights and qualification evaluation remain outside B. Their repository methods return INVALID_STATE and persist nothing until Checkpoint C supplies the authorized behavior.

## 4. Version / lineage

A new master begins with currentVersion = 0. Initial-version creation atomically changes 0 → 1 and inserts version 1. Each subsequent transition requires record.version = expectedVersion + 1, inserts a new ACTIVE immutable version, changes the prior ACTIVE version to SUPERSEDED, and advances the production master's explicit current pointer in one transaction.

Exact historical retrieval addresses (tenantId, masterId, version) and never substitutes current. Current retrieval follows the stored currentVersion pointer and fails INVALID_STATE if its target is absent or not active. History sorts by numeric version and then version reference.

Derivative rows retain the exact tenant/master/version parent. Logical assets retain distinct asset IDs even when checksums match. Exact lineage reconstructs Design → National Edition → Production Master → exact Master Version → optional Derivative → Logical Asset without using provider or storage identifiers as canonical identity.

## 5. Concurrency

CAS uses one database updateMany predicate on (tenantId, masterId, currentVersion = expectedVersion) inside the same Prisma transaction as version insertion and prior lifecycle supersession. A zero-row update aborts before commit. PostgreSQL/Prisma race outcomes and transaction conflicts are normalized by rereading the tenant-scoped current pointer and returning typed STALE_VERSION.

The gated two-client PostgreSQL test forces both writers to reach the same-base CAS. Exactly one writer advances V1 → V2. The loser receives STALE_VERSION; the final current pointer is 2; history contains exactly one superseded V1 and one active V2.

## 6. Tenant safety

Every read and write includes tenantId. Authorization is checked before entity lookup. A foreign tenant cannot read the source lineage, advance or supersede its master, attach a derivative, or register an asset into that lineage. Foreign-tenant reads return NOT_FOUND without disclosing source existence; malformed attachments return INVALID_LINEAGE. Tests also confirm the rejected derivative leaves no row.

## 7. Database

Before mutation, the required identity query returned:

- current_database() = fafo_foundation_commerce_v1d_test
- current_user = fafo_v1d_test

Created one additive migration: prisma/migrations/20260907170000_gallery_checkpoint_b_integrity/migration.sql. It adds an exact derivative-parent unique key and asset foreign key, plus a narrowly scoped master-version immutability trigger. The trigger permits only ACTIVE → SUPERSEDED when every other historical field is unchanged; other updates and deletes fail.

SQL inspection found no drop, destructive alteration, delete cascade, unrelated-table change, provider coupling, or production target. prisma migrate deploy applied the migration to the disposable database and prisma migrate status reports eight migrations, up to date. Production was untouched.

## 8. Tests

- npm.cmd run prisma:generate — PASS, Prisma Client 6.19.3.
- npx.cmd prisma validate — PASS.
- disposable database identity query — PASS.
- npx.cmd prisma migrate deploy — PASS, one additive B migration applied.
- npx.cmd prisma migrate status — PASS, eight migrations, up to date.
- npx.cmd vitest run --config vitest.gallery-postgres.config.ts — PASS, 8/8.
- npx.cmd vitest run tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs — PASS, 34/34.
- npm.cmd run test:editor:postgres — PASS, 17/17.
- npx.cmd tsc --noEmit --incremental false — PASS.
- npx.cmd eslint lib/gallery/repository.ts lib/gallery/prisma-repository.ts tests/unit/gallery-checkpoint-a.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs vitest.gallery-postgres.config.ts — PASS with zero warnings.
- git diff --check — PASS; only pre-existing line-ending notices were emitted.

The B suite covers all requested persistence cases: creation, current/exact/history retrieval, supersession, stale writes, a real same-base race, derivative lineage, same-checksum assets, tenant isolation, cross-tenant rejection, database immutability, and transaction rollback.

## 9. Failures / remediation

The first B test launch failed before tests ran because Vite could not create a temporary config file in the protected linked worktree (EPERM). The established authorized execution path resolved it; the suite then passed 8/8.

The first affected-file ESLint run reported unused-symbol warnings in the new repository. The unused alias and parameter names were removed, then ESLint passed with zero warnings. No behavioral failure remained.

The local patch helper could not traverse the Windows linked-worktree reparse point. The authorized direct worktree write path was used for the same narrow files. No repository history operation occurred.

## 10. Worktree preservation

The baseline recorded 43 pre-existing dirty/untracked files. Hash comparison after implementation found 41 byte-identical and exactly two authorized extensions: prisma/schema.prisma and lib/gallery/repository.ts. The Checkpoint A migration remains unchanged with SHA-256 91BBD2FB622FB248BB7D3B4F41ECB4E4102C0409AEE0125A2EF9EE5DC03BF85E.

New B files:

- lib/gallery/prisma-repository.ts
- prisma/migrations/20260907170000_gallery_checkpoint_b_integrity/migration.sql
- tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs
- vitest.gallery-postgres.config.ts
- docs/readiness/asset-gallery-checkpoint-b.md

No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, deployment, or unrelated edit occurred. Checkpoint A remains intact.

## 11. Scope control

Checkpoint C was not started: no rights evaluation, qualification evaluation, compatibility decision, persisted editor eligibility, or customer-facing eligibility reason service was implemented. Checkpoints D and E were not started. No ingestion, object storage, upload, scanning, binary processing, UI, renderer, simulation, Commerce, provider, Printify, or deployment work occurred.

## 12. Preservation

The validated Checkpoint B implementation remains in the worktree. It was not rolled back. A and B are preserved together as the authorized safe intermediate state.

## 13. Next continuation point

Checkpoint C should consume GalleryRepository, PrismaGalleryRepository, the exact asset-lineage read, the persisted Gallery rights/qualification tables, and the Phase 1A evaluator in lib/domain/editor-assets.ts. C owns append-only rights and qualification persistence, compatibility decisions, and persisted Editor Eligibility resolution.

The main C risk is evidence consistency across the asset and exact master-version tuple. C must validate the stored rights/qualification identity against getAssetLineage and must not treat existence, provider references, Gallery presentation, or a newer current version as proof for the requested historical asset.

## 14. Owner intervention

NONE.

CHECKPOINT A — PASS AND PRESERVED
CHECKPOINT B — PASS AND PRESERVED
A–C MAJOR PACKAGE — IN PROGRESS
CHECKPOINT C — READY FOR CONTINUATION SHIFT