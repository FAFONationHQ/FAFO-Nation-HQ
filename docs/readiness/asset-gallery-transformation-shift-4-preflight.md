# ASSET / GALLERY PIPELINE
# TRANSFORMATION SHIFT 4 — MECHANICAL PREFLIGHT

## 1. RESULT

**PASS.** Shift 4 can land as one coherent Medium implementation: deterministic versioned recipe contract, canonical recipe fingerprint, authoritative validated-input gate, durable transformation operation, CAS/replay/concurrency/tenant hardening, engine interface only, focused tests, and integrated regression. It must stop before engine execution, output storage, output validation, and derivative registration.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- Current dirty inventory matches the completed Shift 3 checkpoint, including the protected Storefront, Editor, A–E, Storage Shift 1–2, and Binary Validation Shift 3 work.
- Shift 3 report exists: `docs/readiness/asset-gallery-binary-validation-shift-3.md`.
- Shift 3 closed at 11 files, 119/119 tests PASS, with 16 migrations up to date. This preflight performed no implementation, schema, migration, test, database, provider, or credential work.

## 3. EXACT REUSE POINTS

| Need | Exact reusable implementation | Shift 4 use |
|---|---|---|
| Tenant-qualified durable identity | Prisma composite IDs and tenant-local operation IDs in `GalleryStorageOperation`, `GalleryIngestionAttempt`, and `GalleryBinaryValidation` | `@@id([tenantId, id])` plus `@@unique([tenantId, operationId])` |
| Material replay identity | SHA-256 request fingerprints in `requestFingerprint` (`lib/gallery/storage.ts`), `galleryIngestionRequestFingerprint` (`lib/gallery/ingestion.ts`), and `fingerprint` (`lib/gallery/binary-validation.ts`) | Hash only canonical, materially relevant transformation request fields |
| Authorization | `permitted(access)` using `custom-shop.operate` in the Gallery repositories | Preserve tenant-safe NOT_FOUND for foreign input |
| Replay and conflict | `register` in `PrismaGalleryBinaryValidationRepository` | Create, recover P2002 by operation/fingerprint, exact replay, otherwise IDEMPOTENCY_CONFLICT |
| CAS/version transitions | `finalize` in `PrismaGalleryBinaryValidationRepository`; `transition` in `PrismaGalleryStorageRepository` | Use `updateMany` with tenant/id/state/version predicates |
| Immutable history | `protect_gallery_binary_validation` in the latest migration | Reuse its request-identity and terminal-state trigger structure |
| Atomic database work | interactive `$transaction` in validation registration and Shift 2 bridge | Gate validated input and create the operation in one PostgreSQL transaction |
| Typed database error recovery | `prismaCode` plus P2002/P2003 handling in Gallery repositories | P2002 reloads the authoritative row; P2003 maps to safe absence/invalid lineage |

Do not copy `canonicalJson` from `lib/domain/editor.ts` directly: it is an editor-private helper and its domain semantics should not become Gallery authority.

## 4. AUTHORITATIVE TRANSFORMATION INPUT

The only required initial input identity is:

`tenantId + GalleryBinaryValidation.id`

Shift 4 must load that row tenant-safely and require `state === "VALID"`. GalleryBinaryValidation is immutable after terminalization and already carries:

- `ingestionAttemptId`, which identifies the exact D attempt;
- `validatorVersion`, `requestFingerprint`, and persisted engineering limits;
- observed SHA-256 checksum and byte count;
- detected format and bounded structural facts;
- acquisition/result evidence and request provenance.

The immutable Shift 2 relation on the ingestion attempt leads to the exact VERIFIED GalleryStorageOperation, opaque reference, receipt, adapter key, and original storage evidence. The D attempt also carries the exact logical asset identity and lineage context. Do not infer or add identity from filename, checksum alone, visual similarity, or a separate storage reference. No additional input identity is necessary.

## 5. RECIPE FOUNDATION MAP

Reuse Node `createHash("sha256")`, Gallery ID validation, frozen typed objects, and the request-fingerprint approach. Do not reuse raw `JSON.stringify` as the recipe canonicalization mechanism because object insertion order would make a logically identical recipe hash differently.

The smallest required new helper is Gallery-local, for example `lib/gallery/transformation.ts`:

1. validate a narrow versioned recipe discriminated union;
2. recursively canonicalize object keys while preserving array order;
3. reject undefined, non-finite numeric values, and unsupported values;
4. serialize canonical JSON and hash it with SHA-256;
5. return a frozen recipe snapshot with `recipeVersion`, canonical JSON, and `recipeFingerprint`.

For Shift 4, persist the immutable canonical recipe snapshot inside each operation. A separate recipe entity is unnecessary until there is owner-authorized shared recipe catalog behavior. Embedding the snapshot makes the historical request self-contained and prevents a mutable recipe registry from changing old operation meaning.

## 6. OPERATION PERSISTENCE MAP

Insert a new Gallery transformation operation model beside `GalleryBinaryValidation` in `prisma/schema.prisma`, with an additive migration after `20260908002000_gallery_binary_validation_evidence_hardening`.

Minimum fields:

- tenant ID and durable row ID;
- tenant-local operation ID and request fingerprint;
- validated input ID (`validationId`) as a tenant-qualified restrict-delete foreign key;
- recipe version, canonical immutable recipe JSON, and recipe fingerprint;
- explicit lifecycle state and integer version;
- immutable request provenance, creation, and update timestamps;
- future-facing resource-limit snapshot only if it materially affects eventual execution.

Use `REGISTERED` at version zero as the Shift 4 initial state. It truthfully records a validated, deterministic transformation request without claiming execution, output, completion, failure, or derivative authority. Future execution transitions belong to Shift 5.

Database-immutable fields should include tenant, IDs, operation ID, request fingerprint, validation ID, recipe version/fingerprint/snapshot, provenance, resource limits, and creation timestamp. The trigger should reject delete and ensure only future declared state/version transitions can change lifecycle fields. Insert must require the linked validation row to be `VALID` in the same tenant.

## 7. ENGINE CONTRACT MAP

Define types only; choose no image library or provider. The boundary should accept:

- tenant and operation identity;
- exact validated input identity and its immutable observed checksum/byte count;
- canonical recipe snapshot and recipe version/fingerprint;
- engine key/version/capability declaration;
- bounded resource limits and `AbortSignal`.

Future result categories should distinguish `SUCCEEDED`, `UNSUPPORTED_CAPABILITY`, `UNCERTAIN`, `FAILED`, and `CANCELLED`. A future success may carry opaque output evidence, but Shift 4 must neither generate nor persist output references. Capability matching must include recipe-version support, and uncertainty must never become success.

## 8. DATABASE / MIGRATION MAP

Current latest migration: `20260908002000_gallery_binary_validation_evidence_hardening`.

Shift 4 should add one additive migration sorted after it, likely with a `20260908003000_...` prefix. The new migration should create the operation table, tenant-qualified validation FK with `ON DELETE RESTRICT ON UPDATE RESTRICT`, tenant-local operation uniqueness, tenant-local request-fingerprint uniqueness, indexes by validation/lifecycle, and a narrow history trigger.

The transaction covers PostgreSQL validation-gate lookup and operation creation only. It cannot include future external transformation execution, acquisition, or output storage. Apply and verify only against `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`; production remains untouched.

## 9. TEST HARNESS MAP

Use `vitest.gallery-binary-validation-postgres.config.ts` as the immediate template for a focused transformation PostgreSQL config and fixture style. Reuse its helpers for tenant IDs, `access`, evidence, timestamp construction, `PrismaClient`, deterministic byte fixtures, lineage creation, verified storage, Shift 2 bridge, and `context` creation.

Relevant current suites:

- `tests/unit/gallery-binary-validation.postgres.integration.test.mjs`
- `tests/unit/gallery-storage-shift2.postgres.integration.test.mjs`
- `tests/unit/gallery-storage.postgres.integration.test.mjs`
- `tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs`
- `tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs`
- `tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs`
- `tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs`
- `tests/unit/gallery-checkpoint-a.test.mjs`
- `tests/unit/editor-assets.test.mjs`
- `tests/unit/editor-domain.test.mjs`
- `tests/unit/editor-persistence.postgres.integration.test.mjs`

For races, copy the two-client construction pattern used in the binary-validation and storage tests: one root Prisma client, one additional PrismaClient, then explicit `$disconnect()` in `finally`.

After adding Shift 4 tests, run:

    npx.cmd vitest run tests/unit/gallery-transformation.postgres.integration.test.mjs tests/unit/gallery-binary-validation.postgres.integration.test.mjs tests/unit/gallery-storage-shift2.postgres.integration.test.mjs tests/unit/gallery-storage.postgres.integration.test.mjs tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs

Then run Prisma generate/validate/migrate status, `npx.cmd tsc --noEmit --incremental false`, affected-file ESLint, and `git diff --check`.

## 10. COMMAND DEFECT SCRUB

10 corrections are required for the Medium implementation command:

1. Gate on `GalleryBinaryValidation.state === "VALID"`, not merely any terminal validation state.
2. Use `tenantId + validationId` as authoritative input; do not add a duplicate storage, checksum, asset, or binary identity field.
3. Persist the validation foreign key, not a mutable copy of validation truth.
4. Bind recipe hashing to canonical JSON; raw `JSON.stringify` is insufficient for recipe objects.
5. Keep canonicalization Gallery-local; do not import the editor-private `canonicalJson` helper as cross-domain authority.
6. Embed immutable recipe snapshot/version/fingerprint in the operation; do not create a separate mutable recipe catalog in Shift 4.
7. Begin as `REGISTERED` version zero; do not add execution/completion/output states or claim an engine ran.
8. Use an interactive database transaction for validated-input gate plus creation, while explicitly excluding external execution from that transaction.
9. Recover P2002 by reloading via operation/fingerprint; map foreign input to tenant-safe NOT_FOUND and P2003 safely.
10. Start the additive migration after `20260908002000...`; current migration count is 16, not 14 or 15.

## 11. SAFE LANDING ASSESSMENT

**PASS.** One Medium shift is sufficient. The foundation is bounded because it creates durable request truth only. Existing binary validation supplies all authoritative input facts, and the current repository has direct patterns for every persistence concern.

No split is needed provided the scope excludes byte acquisition, engine implementation, image processing, output storage, output validation, derivative registration, qualification, eligibility, rights, publication, UI, Commerce, deployment, and provider selection.

## 12. CORRECTIONS FOR SOL MEDIUM

Use one new Gallery-local transformation module, one new operation model, one additive migration, one focused PostgreSQL suite/config, and one readiness report. Keep schema additions limited to the transformation operation and its validation relation. Preserve pre-existing GalleryBinaryValidation semantics and do not modify the current binary validator, storage bridge, ingestion completion, logical asset registration, or eligibility service.

Test exact replay, changed-request conflict, concurrent identical creation, concurrent changed creation, foreign-tenant safe absence, direct SQL immutability, direct SQL invalid-validation gate rejection, transaction rollback, and the absence of asset/derivative/rights/qualification/eligibility/output side effects.

## 13. OWNER DECISIONS, IF ANY

None. Real provider selection remains open and is not needed for deterministic recipe/operation persistence. Final business transformation recipes, engine selection, output policy, and resource budgets remain future decisions, so Shift 4 must retain generic versioned recipe contracts and engineering limit seams rather than invent policy.

## 14. READY-TO-EXECUTE SUMMARY

Shift 4 is mechanically ready. It should consume one exact tenant-scoped `VALID` GalleryBinaryValidation, canonicalize and hash a versioned recipe, atomically create or replay one immutable `REGISTERED` transformation operation, harden that historical record in PostgreSQL, and expose only a future engine contract. The subsequent Shift 5 can attach actual engine execution without changing Shift 4's request authority.

TRANSFORMATION SHIFT 4 PREFLIGHT — PASS
SOL MEDIUM SHIFT 4 — READY
COMMAND DEFECT SCRUB — 10
OWNER INTERVENTION — NONE
