# MERCH CENTER / CUSTOM EDITING — PHASE 1B-2A IMPLEMENTATION REPORT

Date: 2026-09-07

## A. Result

PHASE 1B-2A — PASS. READY FOR PHASE 1B-2B.
Checkpoints A (contract/model), B (transaction/replay), C (PostgreSQL adversarial validation), and D (regression/hygiene/AAR) complete.

## B. Verified starting repository state

Repository: D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1
Branch: codex/pre-v1f-canonical-convergence
HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927
Verified using worktree list, target rev-parse, status, and existing schema diff before editing. Starting state contained 14 modified tracked files and 10 untracked entries (some directories). Recorded SHA-256 baselines for all 28 existing modified/untracked files. Existing Phase 1A/1B-1 work was retained.

## C. Files created

- prisma/migrations/20260907010000_editor_phase_1b2a_save_replay/migration.sql
- docs/readiness/editor-phase-1b2a.md (this AAR)

## D. Files modified

- lib/editor/repository.ts
- lib/editor/prisma-repository.ts
- prisma/schema.prisma
- tests/unit/editor-persistence.postgres.integration.test.mjs

The repository and test files were already untracked Phase 1B-1 work. Generated Prisma client artifacts changed locally in ignored node_modules.

## E. Schema/migration changes

EditorRevision gains nullable saveOperationId and saveRequestFingerprint, plus unique (tenantId, buildId, saveOperationId). PostgreSQL permits legacy null operation IDs. Existing history indexes and the BEFORE UPDATE immutability trigger remain intact; that trigger also protects the new columns.

Generated SQL from the pre-edit schema versus the extended schema. Inspected the two-column ALTER TABLE and one CREATE UNIQUE INDEX, then enclosed them in BEGIN/COMMIT. No second operation/result table. Only the verified disposable database fafo_foundation_commerce_v1d_test on localhost:5432, as fafo_v1d_test, received the migration. Live SELECT current_database(), current_user checks ran before application. All six migrations are applied.

## F. Repository/service contracts added

EditorSaveInput extends the existing revision input with required operationId. EditorSaveResult retains ok/value and typed failures, adding replayed on success. IDEMPOTENCY_CONFLICT extends the failure union; STALE_VERSION, INVALID_STATE, FORBIDDEN, and NOT_FOUND remain. No new service layer or domain semantics.

## G. Durable operation/replay semantics

The immutable revision is the durable result. Lookup uses tenant/build/operation before expected-version CAS. Its sequence gives result version; sequence minus one gives expected version. An exact retry returns the original revision/version/canonical state with replayed: true, including after another save has advanced the build. Resume continues to return the latest build, and replay does not modify it.

The SHA-256 request wrapper binds tenant, build, expected version, the existing editorStateFingerprint, createdAt, createdBy, and effective nextState. Stored canonical JSON is also compared directly because the existing state fingerprint is non-cryptographic. Canonical fingerprint and deterministic revision ID authorities are unchanged. Historical lifecycle state and timestamp are reconstructed from the fingerprint-bound request, never the newer build lifecycle. Callers must preserve the entire request across retries, including timestamp and actor.

## H. Same-operation race behavior

A forced barrier puts two independent client transactions at CAS together. Exactly one new revision commits; the other returns the identical durable result with replayed: true. Same operation with conflicting content yields one success and IDEMPOTENCY_CONFLICT. CAS losses and P2002 unique failures resolve outside the completed/aborted transaction. Genuine PostgreSQL unique-violation fault injection verifies rollback followed by matching-winner replay and conflicting-winner rejection.

## I. Different-operation stale-write behavior

Different operations at the same expected version yield one success and one STALE_VERSION. No automatic retry at a newer version, merge, or overwrite occurs.

## J. Authorization/replay safety

Authorize before operation lookup, within the save transaction, and again on race recovery. Existing tenant-qualified build lookup, ownership checks, subject identity, and custom-shop.operate permission rules are retained. Tests cover guest/customer ownership, another tenant, authorized operators, missing/revoked operator permission, wrong operator subject, and durable ownership changes before retry. Current access must be supplied by the caller using the existing EditorRepositoryAccess contract; an operation ID supplies no access authority.

## K. Transaction/rollback guarantees

CAS version/current-pointer advancement, revision creation, canonical state, and operation metadata share one transaction. Faults after build update but before revision insert, and after revision insert but before commit, leave the original build and history intact with no operation result. The same request then succeeds normally. Unknown database errors propagate after rollback; only unique failures enter winner recovery.

## L. Tests added

Extended the original five PostgreSQL tests to 17 total, retaining stale-write/persistence checks and adding response loss, restart replay, replay after newer state, request conflicts, forced same/different/conflicting operation races, two rollback injection points, replay authorization/revocation, immutable operation metadata, invalid operation/version input, tenant/build operation scoping, database uniqueness, and two unique-failure recovery cases.

## M. Exact tests/checks executed and results

- npx.cmd prisma migrate diff --from-schema-datamodel <TEMP>/editor-1b2a-before.prisma --to-schema-datamodel prisma/schema.prisma --script --output prisma/migrations/20260907010000_editor_phase_1b2a_save_replay/migration.sql — generated only the intended additive SQL; inspected and transaction-wrapped.
- npx.cmd prisma validate — PASS.
- npm.cmd run prisma:generate — PASS, Prisma Client 6.19.3.
- npx.cmd prisma migrate deploy — PASS, disposable database only.
- npx.cmd prisma migrate status — PASS, six migrations, database up to date.
- npm.cmd run test:editor:postgres — final PASS, 17/17.
- npx.cmd vitest run tests/unit/editor-domain.test.mjs tests/unit/store-build.test.mjs — PASS, 11/11 across two files.
- npx.cmd tsc --noEmit --incremental false — PASS.
- npx.cmd eslint lib/editor/repository.ts lib/editor/prisma-repository.ts tests/unit/editor-persistence.postgres.integration.test.mjs — PASS.
- git diff --check (target worktree, safe.directory configured per invocation) — PASS.
- Whitespace scan of changed untracked code/test/migration files — no matches.
- SHA-256 preservation comparison — only the four authorized existing files changed; all other 24 baseline files remain identical.

No production build/deployment, provider execution, or Commerce test/action was needed or performed.

## N. Failures encountered and remediation

The Windows python launcher was an unavailable Store alias; it made no edits. Used the installed Node runtime. The initially guessed local Next.js guide extension was absent; read the existing .md guide before editing. The first PostgreSQL run was 13/14: the conflicting-race fixture accidentally used identical content on both sides. Corrected the fixture, obtained 14/14, then added explicit uniqueness/recovery coverage and obtained 17/17. No repository defect was concealed by the fixture correction. Protected-worktree mutations and tests used escalated execution; no repeated Vite EPERM attempts were needed. Git's existing LF/CRLF notices were informational.

## O. Dirty-worktree preservation

No reset, clean, stash, restore, checkout, switch, commit, merge, rebase, or deployment. Hash comparison retained all protected work outside the four authorized extensions. lib/domain/editor.ts, lib/store/build.ts, storefront/catalog/UI, Commerce/provider code, Phase 1B-1 migration, and the existing harness are unchanged by this shift.

## P. Phase 1B-2B

NOT STARTED. No autosave, local draft/queue storage, network reconciliation, UI, provider, checkout, rendering, approval, or other prohibited follow-on work.

## Q. Remaining Phase 1B-2A work

None within the authorized scope.

## R. Exact Phase 1B-2B launch boundary

Begin only under the next owner authorization at the persisted saveRevision(access, buildId, expectedVersion, input) contract. For each logical save, retain a stable operationId and identical request through retries; consume replayed success as the original revision result, IDEMPOTENCY_CONFLICT as request-ID misuse, and STALE_VERSION as a different-operation conflict. Resume returns the latest state separately. The browser/autosave/network coordination layer remains unimplemented; this report does not authorize it.

## S. Final branch/HEAD/status

Branch and HEAD are unchanged from B. The worktree remains intentionally dirty. The 14 existing tracked modifications remain; the new migration directory and this report are untracked alongside preserved preexisting work. No commit was created. Exact final short status follows below.

## T. Owner intervention required

None for Phase 1B-2A. Phase 1B-2B requires its separate launch authorization.

```text
## codex/pre-v1f-canonical-convergence
 M app/store/challenge-coins/page.tsx
 M app/store/collections/[slug]/page.tsx
 M app/store/collections/page.tsx
 M app/store/fafo-cares/page.tsx
 M app/store/morale-patches/page.tsx
 M app/store/page.tsx
 M app/store/products/[slug]/page.tsx
 M lib/catalog/fafo-storefront-catalog.ts
 M lib/catalog/index.ts
 M lib/catalog/port.ts
 M lib/store/build.ts
 M package.json
 M prisma/schema.prisma
 M tests/unit/store-build.test.mjs
?? app/store/_components/StorefrontHQNavigation.tsx
?? docs/readiness/
?? lib/domain/editor.ts
?? lib/editor/
?? lib/navigation/storefront-hq.ts
?? prisma/migrations/20260907000000_editor_phase_1b1_persistence/
?? prisma/migrations/20260907010000_editor_phase_1b2a_save_replay/
?? public/images/
?? tests/unit/editor-domain.test.mjs
?? tests/unit/editor-persistence.postgres.integration.test.mjs
?? vitest.editor-postgres.config.ts
```
