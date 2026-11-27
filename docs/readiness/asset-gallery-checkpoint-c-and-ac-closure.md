# ASSET / GALLERY PIPELINE
# A–C MAJOR PACKAGE — CONTINUATION SHIFT 3
# CHECKPOINT C + A–C CLOSURE REPORT

Date: 2026-09-07

## 1. Result

CHECKPOINT C PASS. A–C MAJOR PACKAGE PASS.

Checkpoint A remains valid and preserved. Checkpoint B remains valid and preserved. Checkpoint C durable assessment persistence and evidence-backed eligibility resolution passed its focused tests and the combined A+B+C acceptance suite.

## 2. Starting state

Verified repository D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1, branch codex/pre-v1f-canonical-convergence, and HEAD e286eba14d7d515a48dc4bd2845feefd8183c927. The protected dirty state contained validated editor work, Asset/Gallery Phase 1A, Checkpoint A, and Checkpoint B.

The A and B reports ended in their required PASS / PRESERVED states. Both historical migrations and the B PostgreSQL test were present. No Checkpoint C, D, or E implementation existed before this shift.

## 3. Checkpoint C implementation

Extended lib/gallery/repository.ts with exact-context qualification coverage keys and historical rights/qualification retrieval contracts. Extended lib/gallery/prisma-repository.ts with append-only rights and qualification writes, exact historical reads, deterministic newest-first histories, lineage validation, tenant isolation, and typed malformed-input handling.

Created lib/gallery/eligibility-service.ts. It loads the requested logical asset's exact persisted lineage, latest applicable rights history, and exact-context qualification when present. If exact qualification is absent, the latest persisted assessment remains available to the Phase 1A evaluator so it can return the established structured mismatch reason. The service calls evaluateEditorAssetReference from lib/domain/editor-assets.ts and does not introduce a competing eligibility vocabulary.

Eligibility is recomputed from committed dependencies on every request. No mutable eligibility cache or duplicate eligibility table was created, so an older decision cannot remain authoritative after rights, qualification, or version truth changes.

Rights behavior requires exact tenant, asset identity, master/version, EDITOR_REFERENCE purpose, a recognized rights state and decision, provenance, and valid consent history. Qualification behavior requires exact identity, master/version, recognized status, production context, deterministic coverage key, and provenance. Both are append-only.

## 4. Fail-closed behavior

ELIGIBLE is produced only when exact active lineage, affirmative reusable rights, required active consent, exact QUALIFIED production context, and provenance are all present.

Focused tests prove the existing reason vocabulary for:

- RIGHTS_MISSING
- RIGHTS_DENIED
- CONSENT_MISSING_OR_REVOKED
- QUALIFICATION_MISSING
- INCOMPATIBLE
- QUALIFICATION_REVIEW_REQUIRED
- QUALIFICATION_UNKNOWN
- QUALIFICATION_SUPERSEDED
- MASTER_SUPERSEDED
- NATIONAL_EDITION_MISMATCH
- PRODUCT_MISMATCH
- METHOD_MISMATCH
- SURFACE_MISMATCH
- VARIANT_MISMATCH
- CONFIGURATION_MISMATCH

A historical/superseded exact version is evaluated as that version and is never replaced by current. Same checksums, sibling assets, derivatives, and later versions do not inherit evidence.

## 5. Provenance

Each successful evaluation returns the exact design, National Edition, production master, numeric master version, stable version reference, optional derivative, logical asset, qualification coverage key, rights assessment ID, qualification ID, and the lineage/rights/qualification evidence references used.

Repeated equivalent evaluation over unchanged committed truth returns the same result and evidence. Tests compare the exact result twice and verify no asset, version, rights, or qualification mutation or insertion occurs during evaluation.

## 6. Tenant safety

Every assessment write, history read, lineage read, and evaluation is tenant-qualified and requires custom-shop.operate authorization. Foreign-tenant evaluation returns NOT_FOUND without exposing assessment details. Cross-tenant rights and qualification attachments return INVALID_LINEAGE and create no row. Exact asset/master/version foreign keys add database enforcement for assessment lineage.

## 7. Database

Before mutation:

- current_database() = fafo_foundation_commerce_v1d_test
- current_user = fafo_v1d_test

Created one additive migration: prisma/migrations/20260907190000_gallery_checkpoint_c_assessment_integrity/migration.sql.

The migration adds an exact asset/master/version unique key, composite lineage foreign keys for rights and qualifications, and append-only update/delete triggers for both assessment tables. Inspection found no DROP, destructive ALTER, delete cascade, unsafe checksum uniqueness, provider coupling, or unrelated-table change.

prisma migrate deploy applied only this migration to the disposable database. prisma migrate status reports nine migrations and an up-to-date schema. Production was untouched. The A and B migrations were not modified.

## 8. C tests

- npx.cmd vitest run --config vitest.gallery-c-postgres.config.ts — PASS, 11/11.
- Targeted C+B remediation retest — PASS, 19/19.

The 11 C tests cover affirmative eligibility, missing/denied/revoked rights, missing and all non-qualified qualification states, every represented exact-context mismatch, exact superseded history, evidence non-transfer, deterministic history selection, immutable assessments, provenance, observational behavior, and tenant isolation.

## 9. Combined A–C acceptance

Command:

npx.cmd vitest run tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs

Final result: PASS, 6 files and 70/70 tests.

This combined set proves the complete chain from stable asset identity through tenant lineage, National Edition, immutable version and derivative/asset identity, historical rights/consent, exact qualification, eligibility, structured reasons, and reproducible evidence. It also revalidates B's competing-writer CAS and rollback behavior, exact historical retrieval, supersession, same-checksum identity separation, A's structural invariants, Phase 1A's decision taxonomy, and editor persistence.

## 10. Static validation

- npm.cmd run prisma:generate — PASS, Prisma Client 6.19.3.
- npx.cmd prisma validate — PASS.
- npx.cmd prisma migrate status — PASS, nine migrations, up to date.
- npx.cmd tsc --noEmit --incremental false — PASS.
- ESLint over every affected A/B/C Gallery source, test, and config file — PASS with zero warnings.
- git diff --check — PASS; only pre-existing line-ending notices were emitted.

## 11. Failures / remediation

The first combined acceptance run produced 69/70. The B malformed-input regression called recordRights with an empty JavaScript object. C's new implementation dereferenced value before returning the former typed INVALID_STATE result.

Root cause: the TypeScript contract guaranteed a record shape, but the JavaScript regression intentionally exercised the runtime boundary.

Fix: added fail-closed outer and nested assessment shape guards to both rights and qualification persistence. The targeted C+B retest passed 19/19, and the final combined acceptance passed 70/70. TypeScript and ESLint also passed.

No other behavioral defect remained.

## 12. Worktree preservation

The pre-C baseline contained 48 dirty/untracked files. Final hash comparison found 45 byte-identical files and exactly three authorized source/schema extensions:

- prisma/schema.prisma
- lib/gallery/repository.ts
- lib/gallery/prisma-repository.ts

New C files:

- lib/gallery/eligibility-service.ts
- prisma/migrations/20260907190000_gallery_checkpoint_c_assessment_integrity/migration.sql
- tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs
- vitest.gallery-c-postgres.config.ts
- docs/readiness/asset-gallery-checkpoint-c-and-ac-closure.md

Checkpoint A migration SHA-256 remains 91BBD2FB622FB248BB7D3B4F41ECB4E4102C0409AEE0125A2EF9EE5DC03BF85E. Checkpoint B migration SHA-256 remains C7099022AF6CB4095733A55F42BCB2B806F6E5018642252EA1B2F2E98EEF8DC6.

No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, deployment, or unrelated edit occurred. A, B, C, and all prior protected work remain in the worktree.

## 13. Scope control

Checkpoint D was not started. Checkpoint E was not started. No ingestion attempt lifecycle, object storage, uploads, scanning, binary processing, image transformation, thumbnails, Gallery UI, Master Artwork Viewer, picker UI, renderer, preview, simulation, preflight, proof, Commerce, provider, Printify, or deployment work occurred.

## 14. Next continuation point

CHECKPOINT D — READY FOR SEPARATE SHIFT.

D may consume the closed A–C identity, lineage, historical assessment, and eligibility contracts. D remains responsible for storage-neutral registration and ingestion-attempt lifecycle. It must not reinterpret A–C evidence or make storage/provider identifiers canonical identity.

## 15. Owner intervention

NONE.

CHECKPOINT A — PASS AND PRESERVED
CHECKPOINT B — PASS AND PRESERVED
CHECKPOINT C — PASS AND PRESERVED
A–C MAJOR PACKAGE — PASS
CHECKPOINT D — READY FOR SEPARATE SHIFT