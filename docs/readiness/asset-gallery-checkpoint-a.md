# ASSET / GALLERY PIPELINE — A–C MAJOR PACKAGE — CHECKPOINT A REPORT

Date: 2026-09-07

## 1. Result

CHECKPOINT A PASS. The A–C package remains PARTIAL / IN PROGRESS.

## 2. Starting state

Verified `D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1`, branch `codex/pre-v1f-canonical-convergence`, HEAD `e286eba14d7d515a48dc4bd2845feefd8183c927`, and the protected dirty state. The Phase 1A report/contracts were present. The prior aborted attempt left no Gallery schema, migration, repository files, or tests; the empty `lib/gallery` directory contained no artifact.

## 3. Schema

Added tenant-scoped `GalleryDesign`, `GalleryProductionMaster`, `GalleryMasterVersion`, `GalleryDerivative`, `GalleryAsset`, `GalleryRightsAssessment`, and `GalleryQualification` models. Design, National Edition, master, master version, derivative, logical asset, rights, and qualification remain distinct.

Composite tenant keys protect stable identities. Master versions use `(tenantId, masterId, version)` identity and a tenant/master/version-ref uniqueness constraint. Assets link to exact master versions and retain optional derivative identity, binary checksum, MIME type, byte size, opaque storage reference, role, and provenance. Checksum is indexed and deliberately non-unique. Rights and qualification link to both exact asset and master version and retain append-only decision snapshots/provenance. Qualification retains an exact-context `coverageKey` without provider authority.

All historical foreign keys use `ON DELETE RESTRICT`. There are no cascade deletes. The production master structurally holds the current-version pointer; its transactional mutation belongs to Checkpoint B. No ingestion-attempt model was added.

## 4. Domain/repository contracts

Created `lib/gallery/repository.ts`. It defines tenant/current-authorization access, typed results (`NOT_FOUND`, `FORBIDDEN`, `CONFLICT`, `STALE_VERSION`, `INVALID_STATE`), durable record contracts, and the complete repository surface needed by B/C: design/master/version/derivative/asset creation, exact/current retrieval, supersession, rights, and qualification.

The module reuses Phase 1A identity, rights, qualification, and provenance types. It adds structural logical-asset validation without implementing persistence. Same checksum remains valid for distinct logical assets. A method derivative requires derivative lineage. Storage references are opaque identifiers; filesystem paths fail validation. Editor, Commerce, providers, and Gallery presentation remain outside authority.

## 5. Migration

Created `prisma/migrations/20260907150000_gallery_checkpoint_a_foundation/migration.sql` from an exact pre-Checkpoint-A schema snapshot after rejecting an initial database-to-schema diff that exposed unrelated preexisting drift. The retained migration contains only seven Gallery table creations, Gallery indexes, and Gallery foreign keys.

Inspection found no `DROP`, destructive alter, unrelated-table alteration, `ON DELETE CASCADE`, globally unique checksum, provider coupling, or ingestion table. Every new foreign key is tenant-qualified and delete-restricting.

Before deployment, verified `current_database() = fafo_foundation_commerce_v1d_test` and `current_user = fafo_v1d_test`. Migration deployment passed; seven migrations are applied and status reports the disposable database up to date. Production was untouched.

## 6. Tests and validation

- `npx.cmd prisma validate` — PASS.
- `npm.cmd run prisma:generate` — PASS, Prisma Client 6.19.3.
- disposable identity query — PASS.
- `npx.cmd prisma migrate deploy` — PASS.
- `npx.cmd prisma migrate status` — PASS, seven migrations, up to date.
- `npx.cmd vitest run tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs` — PASS, 34/34 across three files: four Checkpoint A structural tests and 30 Phase 1A/editor-domain regressions.
- `npx.cmd tsc --noEmit --incremental false` — PASS.
- `npx.cmd eslint lib/gallery/repository.ts tests/unit/gallery-checkpoint-a.test.mjs` — PASS.
- `git diff --check` — PASS.

## 7. Failures/remediation

The first ordinary Prisma generation hit the known protected-worktree `EPERM` unlinking generated client output. The established authorized execution route passed. TypeScript then rejected a bigint literal under ES2017; replacing it with `BigInt(0)` preserved behavior and passed. Two relation arrays were initially placed on the wrong schema model; Prisma validation caught this before migration deployment, and they were moved to `GalleryAsset`/`GalleryMasterVersion`. An initial migration diff from the live database included unrelated preexisting drift; it was deleted before application and regenerated from the exact pre-A schema. The final SQL is Gallery-only.

## 8. Protected worktree

Preexisting work was preserved. Intentionally extended: `prisma/schema.prisma`. Created: `lib/gallery/repository.ts`, `tests/unit/gallery-checkpoint-a.test.mjs`, `prisma/migrations/20260907150000_gallery_checkpoint_a_foundation/migration.sql`, and this report. No reset, clean, stash, restore, checkout, switch, commit, merge, rebase, deployment, or unrelated edit occurred.

## 9. Scope control

Checkpoint B was not started: no repository implementation, transaction/CAS, supersession behavior, or persistence service. Checkpoint C was not started: no persisted rights/qualification evaluation or eligibility service. Checkpoints D/E were not started. No ingestion, UI, rendering, Commerce, provider, or later-phase work occurred.

## 10. Preservation

The validated Checkpoint A implementation remains in the worktree and was not rolled back.

## 11. Next continuation point

Checkpoint B should implement `GalleryRepository` in a new Prisma-backed Gallery module using the new schema. It must authorize before lookup, create lineage atomically, create versions with current-pointer CAS, preserve exact historical retrieval, supersede transactionally, and return typed stale/conflict results. The key risk is the current-version pointer: B must never leave it referencing a missing version or let concurrent version creation silently overwrite a winner. Checkpoint C should follow later using the persisted rights/qualification rows and Phase 1A evaluator.

## 12. Owner intervention

NONE.

CHECKPOINT A — PASS AND PRESERVED
A–C MAJOR PACKAGE — IN PROGRESS
CHECKPOINT B — READY FOR CONTINUATION SHIFT
