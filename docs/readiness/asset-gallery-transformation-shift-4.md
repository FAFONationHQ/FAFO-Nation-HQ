# Asset / Gallery Pipeline — Transformation Shift 4

## 1. Result

**PASS.** Shift 4 now persists deterministic, tenant-scoped transformation requests as immutable `REGISTERED` operations linked to exact authoritative `VALID` binary-validation evidence. It defines a future engine contract but performs no transformation, produces or stores no output, and creates no downstream Gallery authority.

## 2. Verified starting state

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- The dirty inventory matched the Shift 4 preflight baseline.
- A SHA-256 manifest captured 82 protected starting files before edits.
- The exact pre-Shift integrated regression passed: 11 files, 119 tests.
- No branch switch, reset, clean, stash, restore, commit, merge, rebase, deployment, provider call, credential change, or production-database action occurred.

## 3. Files created or modified

- Modified `prisma/schema.prisma` with the validation relation and `GalleryTransformationOperation` model.
- Created `lib/gallery/transformation.ts`.
- Created `prisma/migrations/20260908003000_gallery_transformation_operation_foundation/migration.sql`.
- Created `tests/unit/gallery-transformation.postgres.integration.test.mjs`.
- Created `vitest.gallery-transformation-postgres.config.ts`.
- Created this report.

No existing migration was changed. Existing Storefront, Editor, A–E, Storage Shift 1–2, and Binary Validation Shift 3 implementation files remained byte-identical to the captured starting manifest, except for the authorized additive schema change.

## 4. Recipe contract

Shift 4 defines one narrow declarative recipe version: `gallery-transformation-recipe/v1`, discriminated by `CAPABILITY_PIPELINE`. Its ordered steps contain a capability identifier and JSON-only parameters. This contract records intent for a future engine; it neither selects nor implements an image processor.

The boundary accepts only plain JSON data with bounded nesting, collection sizes, string lengths, step counts, and total canonical size. It rejects undefined values, non-finite numbers, bigint, functions, accessors, symbols, sparse arrays, cyclic values, non-plain objects, extra structural fields, and unsafe keys or strings. Script, shell, command, executable, arbitrary path, arbitrary remote URL, and credential semantics fail as `INVALID_REQUEST`. Accessor-backed payloads are rejected without invoking their getters.

## 5. Canonicalization and fingerprint

Gallery-local canonicalization recursively sorts object keys with a locale-independent lexical comparator and preserves array order. It normalizes negative zero, serializes the result as canonical JSON, freezes the reconstructed snapshot recursively, and hashes the canonical JSON with Node SHA-256.

Equivalent object insertion order produces the same canonical JSON and recipe fingerprint. Array-order or numeric intent changes produce a different fingerprint. The operation request fingerprint binds tenant, validation identity, recipe version/fingerprint, explicit provenance fields, and creation time; durable row and operation IDs do not alter material request identity.

## 6. Authoritative VALID-input gate

Registration accepts only `tenantId + validationId`. Inside one interactive Prisma transaction it reloads that exact tenant-qualified `GalleryBinaryValidation` and requires persisted state `VALID` before creating the operation. Caller claims, filenames, MIME claims, checksums, storage references, or cross-tenant IDs cannot substitute for the validation record.

`PENDING`, `INVALID`, `UNSUPPORTED`, `UNKNOWN`, `INDETERMINATE`, and `FAILED` all fail closed. A foreign-tenant validation returns tenant-safe `NOT_FOUND`; an in-tenant non-`VALID` record returns `AUTHORITATIVE_INPUT_INVALID`. The database trigger independently requires the linked validation to be `VALID` with observed checksum, observed byte count, result evidence, and completion time.

## 7. Immutable recipe snapshot and durable operation

Each operation embeds `recipeVersion`, canonical recipe JSON, and its SHA-256 `recipeFingerprint`. There is no mutable recipe catalog. The minimum durable row contains tenant and row identity, tenant-local operation identity, request fingerprint, tenant-qualified validation foreign key, recipe material, `REGISTERED` state, version zero, request provenance, and timestamps.

The schema contains no execution result, output reference, output bytes, output validation, derivative, rights, qualification, compatibility, eligibility, publication, provider, or credential field. Registration does not call an engine and does not create or change assets, derivatives, rights assessments, or qualifications.

## 8. Lifecycle and CAS foundation

The only Shift 4 lifecycle truth is `REGISTERED` at version zero. `compareAndRead` provides an authorized tenant-scoped version precondition and returns typed `STALE_STATE` evidence on a mismatch. No mutation or execution transition is exposed in this shift.

The database trigger rejects every material update and every delete. It also rejects any insert that does not begin exactly at `REGISTERED` / version zero. A future execution shift must add its declared transitions deliberately through a new migration and version-qualified CAS; Shift 4 cannot be coerced into success, failure, or output truth.

## 9. Replay, idempotency, and concurrency

Tenant-local unique constraints protect both operation ID and material request fingerprint. Exact replay reloads the authoritative row and returns `replayed: true`, including after a new repository instance simulates response loss or process restart. Reusing an operation ID with changed material returns `IDEMPOTENCY_CONFLICT`.

P2002 recovery reloads by operation identity and then request fingerprint. P2003 maps to tenant-safe absence. Concurrent identical requests resolve to one row plus one replay; concurrent materially different requests under one operation ID resolve to one row plus one typed conflict. Injecting a failure after create proves the transaction leaves no partial operation.

## 10. Tenant isolation

Authorization continues to require `custom-shop.operate`. Every read, precondition check, validated-input lookup, create, replay lookup, uniqueness rule, primary key, index path, and foreign key is tenant-qualified. Tests prove tenant A cannot read, register against, or infer tenant B's validation or transformation operation while tenant B retains its own exact replay.

## 11. Database hardening

The additive migration creates:

- composite primary key `(tenantId, id)`;
- tenant-local unique operation ID and request fingerprint;
- tenant-qualified validation foreign key with `ON DELETE RESTRICT ON UPDATE RESTRICT`;
- validation-history and lifecycle indexes;
- insert validation for fingerprint shape, recipe version/shape, provenance, timestamps, initial lifecycle, and authoritative `VALID` evidence;
- update and delete rejection for immutable history.

Direct SQL adversarial checks proved that recipe mutation, operation-identity mutation, false `SUCCEEDED` state, deletion, and insertion against `PENDING` validation are rejected.

## 12. Transformation-engine contract

`GalleryTransformationEngine` is a type-only future seam. Its request carries tenant and operation identity, exact validation identity and observed checksum/byte count, the canonical recipe snapshot/version/fingerprint, engine key/version/capabilities, bounded resource limits, and `AbortSignal`. Its future result categories distinguish `SUCCEEDED`, `UNSUPPORTED_CAPABILITY`, `UNCERTAIN`, `FAILED`, and `CANCELLED`.

No engine implementation, image library, storage provider, processor, execution orchestration, or output persistence exists in Shift 4. `UNCERTAIN` cannot become success through this foundation.

## 13. Adversarial validation and repair

The first focused suite passed 10/10. A subsequent manual adversarial review found that early semantic reads could observe accessor-backed top-level or step objects before canonical rejection and that separator-bearing relative path strings were too permissive. The smallest repair moved all semantic inspection after descriptor-safe canonicalization and rejected path separators except in the fixed recipe-version token. The repaired focused suite passed 10/10; getter tests prove no accessor was invoked.

The suite actively covers canonical equivalence and material sensitivity, executable/path/URL/credential payload rejection, authoritative `VALID` gating, every non-`VALID` state, caller spoof resistance, restart replay, changed replay, concurrent identical and competing creation, stale CAS, illegal lifecycle claims, tenant isolation, immutable snapshot and identity, direct SQL bypass, transaction rollback, false success prevention, and absence of downstream authority.

## 14. Validation evidence

- Focused Shift 4 PostgreSQL: **10/10 PASS** after repair.
- Exact integrated regression: **12 files, 129/129 PASS**.
- TypeScript: `npx.cmd tsc --noEmit --incremental false` — **PASS**.
- Affected-file ESLint — **PASS**.
- Prisma validate — **PASS**.
- Prisma generate — **PASS**.
- Disposable database identity — `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`.
- Migration deploy/status — **17 migrations applied; schema up to date**.
- `git diff --check` — **PASS**.

## 15. Protected-worktree closure

- Final branch: `codex/pre-v1f-canonical-convergence`.
- Final HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Protected starting files compared: 82.
- Protected-file mismatches outside the authorized schema change: **0**.
- Unexpected changes: **0**.
- Production database: **untouched**.
- Real provider selection: **owner decision open**.
- Owner intervention: **none**.
