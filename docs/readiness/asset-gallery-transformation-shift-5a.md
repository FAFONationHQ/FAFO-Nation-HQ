# Asset / Gallery Pipeline — Transformation Shift 5A

## 1. RESULT

**PASS.** Shift 5A now claims an immutable transformation execution before work begins, reacquires the exact authoritative validated source bytes, runs one whitelisted deterministic Sharp recipe, returns transformed PNG bytes only in process memory, and persists truthful engine-result evidence. No durable transformed-output storage, output validation, derivative registration, qualification, eligibility, publication, provider selection, deployment, or production database work occurred.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- Shift 4 and Shift 5 preflight evidence existed and matched the protected worktree.
- A SHA-256 manifest captured 88 dirty/protected files before editing.
- Exact starting regression: 12 files, 129/129 tests passed.
- Starting disposable migration history: 17 migrations, up to date.
- No unexpected mutation was found before implementation.

## 3. FILES CREATED/MODIFIED

- Modified `package.json` and `package-lock.json` for direct Sharp ownership.
- Modified `prisma/schema.prisma` with the execution-attempt relation/model.
- Modified `lib/gallery/transformation.ts` only to carry authoritative input bytes and bounded dimension/pixel limits through the existing provider-neutral engine contract, and to return typed in-memory PNG output.
- Created `lib/gallery/transformation-execution.ts`.
- Created `prisma/migrations/20260908004000_gallery_transformation_execution/migration.sql`.
- Created `prisma/migrations/20260908004100_gallery_transformation_execution_evidence_hardening/migration.sql`.
- Created `tests/unit/gallery-transformation-execution.postgres.integration.test.mjs`.
- Created `vitest.gallery-transformation-execution-postgres.config.ts`.
- Created this report.

No earlier migration or unrelated Storefront, Editor, Gallery, storage, validation, Commerce, provider, credential, or UI file was rewritten.

## 4. SHARP DIRECT DEPENDENCY

`sharp` is now an exact direct application dependency at `0.35.3`; npm changed the root dependency/lock ownership from transitive optional use to direct runtime use. `npm.cmd ls sharp --depth=0` reports `sharp@0.35.3`, and `npm.cmd ci --dry-run --ignore-scripts` reports the lockfile up to date. The engine records both Sharp and libvips versions in `engineVersion`; the verified local identity is Sharp 0.35.3 with libvips 8.18.3.

Sharp remains behind `GalleryTransformationEngine`. No Sharp type or escape hatch enters the recipe, repository, persistence, or caller-facing execution request.

## 5. ENGINE IMPLEMENTATION

`SharpGalleryTransformationEngine` implements exactly one capability: `image.resize` for `gallery-transformation-recipe/v1`. The only accepted parameter shape is `{ width, height, mode: "contain" }`. It receives a `Uint8Array`, never a path or URL; uses `failOn: "warning"`, sequential input, input-pixel limiting, fixed transparent background/centre fit, and a fixed PNG encoder configuration; and omits metadata output.

Engine identity is `sharp-png-v1` plus the exact Sharp/libvips version. Unsupported capabilities or shapes return `UNSUPPORTED_CAPABILITY`; malformed input and known resource rejection return `FAILED`; cancellation returns `CANCELLED`. Raw Sharp errors are never persisted or returned.

## 6. AUTHORITATIVE SOURCE-BYTE PATH

The execution repository resolves only this tenant-qualified persisted chain:

`GalleryTransformationOperation` (`REGISTERED`) → `GalleryBinaryValidation` (`VALID`, PNG, immutable checksum/byte count/structural facts) → `GalleryIngestionAttempt.storageOperationId` → `GalleryStorageOperation` (`VERIFIED`, exact matching reference/checksum/byte count/MIME/evidence).

The service passes the resulting adapter key and opaque storage reference to the existing `GalleryBinaryAcquisitionPort`. It accepts no path, URL, replacement identity, storage reference, checksum, byte count, or tenant assertion from the caller. Before Sharp receives bytes, the service bounds the stream, recomputes SHA-256 and byte count, checks any reported count, and compares all values to the persisted `VALID` evidence. Tests use `DeterministicGalleryBinaryAcquisitionPort`; 5A does not choose a durable provider adapter.

## 7. EXECUTION LIFECYCLE

`GalleryTransformationExecution` is append-only attempt truth. It begins `CLAIMED` at version zero before source acquisition or Sharp invocation. A bounded `claimExpiresAt` lease distinguishes an active duplicate from a crashed/abandoned attempt.

One CAS transition from `CLAIMED`/version zero records exactly one terminal result at version one:

- `ENGINE_SUCCEEDED`: Sharp actually produced bounded PNG bytes, and independently verified checksum/count/dimensions plus engine/recipe/input/output evidence are persisted. The bytes remain in memory only.
- `FAILED`: a known source, recipe, image, integrity, or resource failure with redacted evidence.
- `UNCERTAIN`: timeout, cancellation, non-cooperative source/engine, expired claim, or ambiguous execution.

Terminal rows and all material request identity are database-immutable. `REGISTERED` continues to mean only a Shift 4 request; it was not converted into execution truth.

## 8. DETERMINISM

The deterministic identity binds the immutable transformation operation and recipe, exact validated input checksum/count, engine key/version/capabilities, immutable engineering limits, retry lineage, provenance, and creation time. Sharp uses fixed operation and PNG encoder settings with metadata omitted.

The focused test executes the same authoritative source and recipe through a restarted repository/engine instance and a differently chunked input stream. It proves byte-for-byte identical output. On a replay of persisted `ENGINE_SUCCEEDED`, 5A reruns the deterministic engine to recreate ephemeral bytes and refuses them with `DETERMINISM_MISMATCH` unless checksum, count, MIME type, width, and height match the immutable prior evidence.

## 9. RESOURCE/SECURITY LIMITS

Documented configurable engineering defaults are 25 MiB input, 25 MiB output, 4096 maximum width, 4096 maximum height, 16,777,216 pixels, and 15 seconds. Fail-closed hard ceilings prevent request configuration above 25 MiB input/output, 8192 width/height, 16,777,216 pixels, and 30 seconds.

Source dimensions from immutable binary-validation facts are checked before engine invocation. Sharp receives the execution pixel ceiling as decoder bomb protection. Output checksum/count, PNG signature, MIME type, dimensions, pixels, and output byte ceiling are independently checked after the engine. Both source acquisition and engine promises are raced against `AbortSignal`, including non-cooperative implementations. The recipe whitelist, Shift 4 path/URL/script/credential rejection, tenant authorization, opaque storage identities, fixed in-memory Sharp input, and redacted error codes prevent arbitrary filesystem/network/command access and credential leakage.

## 10. REPLAY/CONCURRENCY/CAS

Tenant-local unique operation ID and request fingerprint converge exact duplicate claims. Changed limits/material under one operation identity return `IDEMPOTENCY_CONFLICT`. Concurrent exact execution returns one active `CLAIMED` owner and `IN_PROGRESS` to the duplicate; the engine is invoked once. Transformation version mismatch returns `STALE_STATE`.

An exact replay of `FAILED` or `UNCERTAIN` does not silently rerun. An expired `CLAIMED` attempt becomes `UNCERTAIN`. A new execution may proceed only with a new identity and explicit `retryOfExecutionId` referencing a same-tenant, same-transformation `FAILED` or `UNCERTAIN` attempt. Successful response-loss replay reconstructs ephemeral bytes deterministically and checks them against persisted evidence.

## 11. DATABASE HARDENING

Migration `20260908004000_gallery_transformation_execution` adds the composite tenant identity, tenant-local operation/fingerprint uniqueness, tenant-qualified restrict-delete transformation and retry foreign keys, lifecycle/retry/lease indexes, engine and limit snapshots, exact input identity, ephemeral-output evidence fields, provenance, and timestamps. Its trigger requires an exact `REGISTERED` operation backed by authoritative `VALID` PNG evidence, allows only the declared CAS terminal transitions, protects material identity, and rejects deletion.

The post-green adversarial review showed that a direct SQL caller could supply non-null but mismatched success evidence. Because the first migration had already been applied, it was preserved. Additive migration `20260908004100_gallery_transformation_execution_evidence_hardening` replaces the trigger with exact Sharp capability/version constraints and binds success evidence to the immutable recipe, engine, input, output, dimensions, and limits. It also validates structured failure/uncertainty evidence. Direct SQL state spoofing, identity mutation, terminal mutation, and deletion are tested and rejected.

## 12. ADVERSARIAL DEFECTS FOUND/FIXED

After the initial 11/11 focused pass, three recoverable gaps were found:

1. A source reader that ignored cancellation could be classified as known failure instead of uncertainty. Source acquisition is now raced against the abort signal and timeout becomes `UNCERTAIN`.
2. The service trusted engine-reported output checksum/count. It now independently hashes and measures bytes and checks PNG signature, MIME, dimensions, pixels, and limits.
3. The database accepted non-null success evidence without binding its fields to the row. The additive evidence-hardening migration closes that direct SQL bypass.

The repaired focused suite passed 13/13, and the full integrated suite then passed 142/142.

## 13. FOCUSED TESTS

`npx.cmd vitest run --config vitest.gallery-transformation-execution-postgres.config.ts` — **13/13 PASS** after repair.

Coverage includes deterministic Sharp success/replay, direct dependency identity, no downstream authority, whitelist rejection, exact source integrity, malformed images, input/output/dimension/pixel limits, non-cooperative engine timeout, non-cooperative source timeout, dishonest engine output, concurrent duplicate claim, expired claim and linked retry, stale CAS, changed execution material, tenant crossover, and direct SQL immutability/evidence bypass.

## 14. INTEGRATED REGRESSION

Exact integrated regression through Shift 5A, Shift 4, Shift 3, Storage 2, Storage 1, A–E, editor-assets, editor-domain, and editor-persistence: **13 files, 142/142 PASS**.

Additional validation:

- TypeScript `--noEmit --incremental false`: PASS.
- Affected-file ESLint: PASS.
- Prisma validate and generate: PASS.
- Prisma migrate status: 19 migrations, disposable schema up to date.
- `npm.cmd ls sharp --depth=0`: direct `sharp@0.35.3` PASS.
- `npm.cmd ci --dry-run --ignore-scripts`: package/lockfile integrity PASS.
- `git diff --check`: PASS.

## 15. PROTECTED-WORKTREE AUDIT

- Final branch: `codex/pre-v1f-canonical-convergence`.
- Final HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Protected starting manifest: 88 files.
- Intended pre-existing modifications: `package.json`, `prisma/schema.prisma`, and the Shift 4 transformation contract.
- Intended new tracked modification: `package-lock.json`.
- Intended new files: execution implementation, two additive migrations, focused test/config, and this report.
- Protected-file mismatches outside authorized files: none.
- Unexpected changes: none.

## 16. PRODUCTION DB STATUS

Production database: **UNTOUCHED**. The database identity was confirmed as `fafo_foundation_commerce_v1d_test` / `fafo_v1d_test` before migration. Only migrations `20260908004000` and `20260908004100` were applied there. Final migration status reports 19 migrations and an up-to-date disposable schema.

## 17. SCOPE NOT ENTERED

No output bytes were durably stored. No output `GalleryStorageOperation`, storage receipt, output ingestion, output `GalleryBinaryValidation`, `GalleryDerivative`, or output `GalleryAsset` was created. Rights, qualification, compatibility, editor eligibility, publication, provider qualification, storefront UI, Master Artwork Viewer, Commerce, credentials, deployment, and production data were not touched.

## 18. 5B DEPENDENCIES

Shift 5B must supply an owner-selected durable storage adapter/provider behind provider-neutral read/write seams, register a storage operation before write, reconcile uncertain writes, verify the durable receipt, bridge the stored output into ingestion, and reuse Binary Validation 3. It can use the immutable `ENGINE_SUCCEEDED` checksum/count/dimensions and deterministically replayed in-memory bytes from 5A. It must not treat 5A success as stored or validated output.

## 19. OWNER DECISIONS REMAINING

Sharp is resolved and directly owned. Durable output storage provider/adapter selection remains open. Production qualification, compatibility, editor eligibility, publication, and provider qualification remain separate future owner decisions.

TRANSFORMATION SHIFT 5A — PASS
SHARP DIRECT DEPENDENCY — COMPLETE
DETERMINISTIC TRANSFORMATION EXECUTION — COMPLETE
TRUTHFUL EXECUTION LIFECYCLE — COMPLETE
DURABLE OUTPUT STORAGE — NOT STARTED
OUTPUT BINARY VALIDATION — NOT STARTED
DERIVATIVE REGISTRATION — NOT STARTED
SHIFT 4 — PASS AND PRESERVED
BINARY VALIDATION SHIFT 3 — PASS AND PRESERVED
STORAGE SHIFTS 1–2 — PASS AND PRESERVED
A–E FOUNDATION — PASS AND PRESERVED
PRODUCTION DATABASE — UNTOUCHED
DURABLE STORAGE PROVIDER — OWNER DECISION OPEN
OWNER INTERVENTION — NONE
