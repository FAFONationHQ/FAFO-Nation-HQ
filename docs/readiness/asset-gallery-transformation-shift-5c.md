# Asset / Gallery Transformation Shift 5C Closure

## 1. RESULT

**PASS.** Shift 5C now closes the authorized transformed-derivative path from a successful 5A execution and VERIFIED 5B durable object through provider-neutral acquisition, the existing Shift 3 binary validator, immutable output provenance, and durable Gallery derivative/asset registration.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Starting evidence: 5B 15/15 focused and 157/157 integrated PASS; 20 disposable migrations.
- Fresh pre-edit manifest: 102 dirty/protected files, captured in `fafo-shift5c-pre-manifest.json`.
- Production database was not accessed or changed.

## 3. FILES CREATED/MODIFIED

Created:

- `lib/gallery/transformation-derivative.ts`
- `prisma/migrations/20260908006000_gallery_transformation_derivative_registration/migration.sql`
- `tests/unit/gallery-transformation-derivative-registration.postgres.integration.test.mjs`
- `vitest.gallery-transformation-derivative-registration-postgres.config.ts`
- `docs/readiness/asset-gallery-transformation-shift-5c.md`

Modified:

- `lib/gallery/durable-storage.ts`
- `prisma/schema.prisma`

No unrelated protected file changed.

## 4. EXACT 5C INPUT GATE

The service derives authority from persisted tenant-scoped records. It requires the requested execution to belong to the requested transformation, remain `ENGINE_SUCCEEDED` at version 1, and retain exact PNG checksum, byte count, MIME, and result evidence. The transformation must remain `REGISTERED` at version 0. Its source validation must be `VALID` PNG with structural and result evidence; its ingestion must be `COMPLETED`; and its resulting source asset must match the historical master/version and exact validation/storage metadata.

The output storage operation must belong to that execution and remain `VERIFIED` with a storage reference, receipt, verification evidence, timestamp, and exact execution output metadata. Callers cannot supply output bytes, URLs, paths, storage references, checksums, byte counts, MIME values, recipe data, engine facts, tenant facts, or lineage metadata.

## 5. PROVIDER-NEUTRAL ACQUISITION

`GalleryDurableStorageBinaryAcquisitionPort` adapts the existing `GalleryDurableStorageAdapter.get` contract to the existing `GalleryBinaryAcquisitionPort`. Its expected identity is fixed from the VERIFIED storage record: tenant, opaque adapter key, opaque storage reference, checksum, byte count, and MIME. It bounds the provider call, propagates cancellation, copies returned bytes, checks provider metadata and content integrity, and returns neutral acquisition evidence containing the opaque read receipt.

No Cloudflare, R2, S3 SDK, bucket, credential, or provider response type appears in the neutral bridge or 5C orchestration.

## 6. SHIFT-3 VALIDATION REUSE

5C calls `GalleryBinaryValidationService.validate` with `PrismaGalleryBinaryValidationRepository`. The existing validator retains byte limits, timeout/cancellation, streaming SHA-256 and byte counting, PNG signature/chunk/CRC/structure parsing, terminal states, evidence, idempotency, and immutable-history behavior. No second validator or validation lifecycle was added.

## 7. OUTPUT VALIDATION BINDING

The output ingestion attempt is created through `PrismaGalleryStorageIngestionBridge` from the exact VERIFIED output storage record. A final registration transaction rechecks that the selected output validation belongs to that ingestion, is `VALID` at version 1, used the requested validator version, detected PNG, and has checksum, byte count, structural facts, and result evidence matching the VERIFIED output.

## 8. IMMUTABLE PROVENANCE

`GalleryTransformationDerivativeRegistration` snapshots the source asset, execution, output storage operation, output ingestion, output validation, derivative, output asset, design/edition, master/version/version reference, output checksum/MIME/byte count/storage reference, operation fingerprint, provenance evidence, and creation time. The record never reconstructs historical identity from a mutable current-version pointer.

The database history guard rejects update and delete. Foreign keys, unique constraints, and the insert guard reject incomplete or substituted lineage.

## 9. DERIVATIVE REGISTRATION

Only a `VALID` output reaches the registration transaction. That transaction creates one `GalleryDerivative`, registers one `METHOD_DERIVATIVE` `GalleryAsset` through the existing Gallery repository, and inserts the immutable registration record. Any failure rolls back the newly created derivative and asset together.

Registration adds no rights, consent, compatibility, qualification, eligibility, provider qualification, publication, storefront availability, or Commerce state.

## 10. DERIVATIVE IDENTITY / LINEAGE

Canonical identity uses existing tenant, derivative ID, asset ID, production master ID, historical numeric version, and immutable version reference. Filename, provider key, object key, storage receipt, and current-master pointer are not derivative identity. A later master version does not alter a registered historical version-1 derivative.

## 11. FAILURE / RESUME MODEL

- VERIFIED storage with no validation: bridge the exact object and start Shift 3 validation.
- Running/terminal validation: existing validation idempotency and terminal-history rules apply.
- Invalid, missing, corrupt, inaccessible, uncertain, or metadata-mismatched output: persist truthful terminal validation evidence and create no derivative.
- `VALID` validation with no registration: replay resumes at registration without repeating a successful validation.
- Registration failure: output validation remains durable; derivative/asset creation rolls back.
- Response loss after registration: the same request returns the existing registration.
- Explicit acquisition recovery uses a fresh validation identity and validator version; it does not rewrite terminal evidence.

No distributed atomicity is claimed between durable object storage and PostgreSQL.

## 12. REPLAY / IDEMPOTENCY / CONCURRENCY

The tenant-scoped operation ID and full material fingerprint converge exact response-loss replays. Unique execution, storage, ingestion, validation, derivative, and asset bindings prevent parallel lawful registrations for identical provenance. A concurrent exact replay produces one registration, one new derivative, and one output asset. Changed identity or provenance cannot reuse the completed operation. Expected execution and output-validation versions fail closed.

## 13. DATABASE HARDENING

Migration `20260908006000_gallery_transformation_derivative_registration` is additive and is migration 21. It creates the registration table, tenant-scoped primary/unique/index constraints, restricted foreign keys to source/output assets and all pipeline stages, exact shape/provenance checks, a cross-record provenance insert guard, and immutable update/delete protection.

It was applied only to `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`. `prisma migrate status` reports all 21 migrations applied and the disposable schema up to date.

## 14. SECURITY / TENANT ISOLATION

Both input gate and registration require `custom-shop.operate`, validate tenant and subject identifiers, and scope every lookup and constraint by tenant. Cross-tenant attempts resolve no authoritative execution and create no ingestion, validation, derivative, asset, or registration. Provider credentials and provider-specific types remain inside the provider adapter.

## 15. ADVERSARIAL DEFECTS FOUND/FIXED

- Prisma's generated long constraint names collided and exceeded PostgreSQL's 63-byte limit. Explicit short stable names and exact compound one-to-one uniqueness were added before migration deployment.
- The first neutral acquisition bridge checked returned byte integrity but did not bind current provider MIME metadata to the VERIFIED storage snapshot. The bridge now requires exact tenant/reference/checksum/byte-count/MIME agreement before Shift 3 receives bytes.
- Duplicate output asset identity initially surfaced as a generic persistence failure. It now reports `LINEAGE_INVALID`, while the transaction rolls back the new derivative.
- Test-fixture-only defects in pending-storage setup and BigInt assertion formatting were corrected; no production behavior was changed for those fixture issues.

The focused and inherited integrated suites cover unverified storage; wrong tenant, transformation, execution, storage and adapter; checksum, byte-count and MIME integrity; corrupt, invalid-CRC and malformed PNG behavior; missing provenance; replay; concurrency; stale versions; crash resume; registration rollback; response loss; SQL mutation/deletion; lineage substitution; provider leakage; and retained authority containment.

## 16. FOCUSED TESTS

`npx.cmd vitest run --config vitest.gallery-transformation-derivative-registration-postgres.config.ts`

**17/17 PASS.** One test file passed.

## 17. INTEGRATED REGRESSION

The exact preflight-defined 15-file regression through Shift 5C, 5B, 5A, Shift 4, Shift 3, Storage 1-2, A-E, and Editor asset/domain/persistence foundations passed.

**174/174 PASS.** Fifteen test files passed; the 17 new tests add to the preserved 157-test baseline.

## 18. PROTECTED-WORKTREE AUDIT

The 102-file pre-edit manifest was rehashed after implementation. Exactly two protected files changed as authorized: `lib/gallery/durable-storage.ts` and `prisma/schema.prisma`. No protected file is missing and there are zero unexpected mismatches. The five new 5C files are additive and expected.

## 19. PRODUCTION DB STATUS

**UNTOUCHED.** Only the identity-guarded disposable PostgreSQL database was migrated and tested.

## 20. SCOPE NOT ENTERED

No storefront UI, Master Artwork Viewer, Gallery presentation/retrieval UI, rights or consent grant, compatibility decision, production/provider qualification, editor eligibility, publication, storefront availability, Commerce behavior, provider production job, Printify submission, checkout activation, production credential use, deployment, or production migration was entered.

## 21. NEXT SAFE DEPENDENCY

The next work may consume the registered transformed derivative only through a separately authorized phase that preserves the distinction between existence and qualification/eligibility/publication. Shift 5C itself stops at durable derivative registration.

## 22. OWNER DECISIONS REMAINING

None are required for Shift 5C closure. Rights, consent, compatibility, production qualification, provider qualification, editor eligibility, publication, storefront presentation, Commerce use, deployment, and production migration remain future owner-controlled decisions.

TRANSFORMATION SHIFT 5C — PASS

VERIFIED-STORAGE→BINARY-VALIDATION BRIDGE — COMPLETE

OUTPUT BINARY VALIDATION — COMPLETE

IMMUTABLE OUTPUT PROVENANCE — COMPLETE

DERIVATIVE REGISTRATION — COMPLETE

DERIVATIVE AUTHORITY CONTAINMENT — PASS

PROVIDER-NEUTRAL BOUNDARY — PRESERVED

FOCUSED TESTS — 17/17 PASS

INTEGRATED REGRESSION — 174/174 PASS

CURRENT MIGRATION COUNT — 21

PROTECTED-WORKTREE AUDIT — PASS

TRANSFORMATION SHIFT 5B — PASS AND PRESERVED

TRANSFORMATION SHIFT 5A — PASS AND PRESERVED

SHIFT 4 — PASS AND PRESERVED

BINARY VALIDATION SHIFT 3 — PASS AND PRESERVED

STORAGE SHIFTS 1–2 — PASS AND PRESERVED

A–E FOUNDATION — PASS AND PRESERVED

PRODUCTION DATABASE — UNTOUCHED

PRODUCTION DEPLOYMENT — NOT PERFORMED

OWNER INTERVENTION — NONE
