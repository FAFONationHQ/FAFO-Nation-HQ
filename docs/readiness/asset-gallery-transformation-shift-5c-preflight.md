# Asset / Gallery Pipeline — Transformation Shift 5C Preflight

## 1. RESULT

**PASS.** Shift 5C is a coherent implementation landing after 5B. It can reuse the existing verified-storage bridge and Binary Validation Shift 3 without a second validator or R2-specific Gallery behavior. The only new implementation work is a provider-neutral acquisition adapter and one immutable derivative-registration provenance record with its additive migration and guards.

## 2. VERIFIED POST-5B STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Worktree remains intentionally dirty and protected; no reset, clean, checkout, stash, commit, migration, dependency, test, provider, or production action occurred in this preflight.
- `docs/readiness/asset-gallery-transformation-shift-5b.md` records 15/15 focused and 157/157 integrated PASS.
- Current disposable database identity is `fafo_foundation_commerce_v1d_test` / `fafo_v1d_test`; `prisma migrate status` reports 20 migrations and up-to-date schema.
- The 5B boundary repair remains present: only `lib/gallery/cloudflare-r2-storage-adapter.ts` names the R2 adapter key or imports the AWS SDK. Provider-neutral code carries only an opaque adapter key.

## 3. EXACT 5C INPUT GATE

Before registering output validation, 5C must require one tenant-qualified chain:

`GalleryTransformationExecution` is `ENGINE_SUCCEEDED` with output checksum, byte count, MIME `image/png`, dimensions, immutable engine/result evidence
→ `GalleryStorageOperation` has `transformationExecutionId` equal to that execution, is `VERIFIED`, and has matching observed checksum/count/MIME, reference, receipt, verification evidence, and timestamp
→ one output `GalleryIngestionAttempt` is registered through `PrismaGalleryStorageIngestionBridge` for that storage operation, with identical output metadata/reference
→ Shift 3 receives only that ingestion attempt through `PrismaGalleryBinaryValidationRepository.getAuthoritativeInput`.

The durable storage migration already guards the execution-to-storage identity and exact output metadata. The storage-ingestion bridge independently requires verified storage receipt truth and matching candidate metadata. The 5C service must additionally prove that the execution's transformation resolves to a persisted source `GalleryAsset` on the same tenant/master/version lineage before a derivative can be registered. No caller-provided bytes, URL, path, object key, checksum, storage reference, execution identity, or tenant assertion is authoritative.

## 4. SHIFT-3 BINARY VALIDATION REUSE MAP

Reuse `GalleryBinaryValidationService.validate`, `PrismaGalleryBinaryValidationRepository`, and `GalleryBinaryAcquisitionPort` unchanged. Registration persists a `PENDING` tenant-qualified validation tied to the output ingestion attempt; `getAuthoritativeInput` resolves only a matching `VERIFIED` storage operation. The validator then streams bytes under its persisted limit snapshot, computes SHA-256 and byte count, rejects mismatch, detects format, validates PNG signature/chunks/CRC/IHDR/PLTE/IDAT/IEND structure, dimensions, bit depth, color model, alpha facts, transparency/orientation metadata, and stores one terminal result.

Terminal behavior is existing Shift 3 truth: `VALID`, `INVALID`, `UNSUPPORTED`, `UNKNOWN`, `INDETERMINATE`, or `FAILED`; replay compares immutable terminal evidence. Only `VALID`, `PNG`, complete structural facts, observed checksum/count equal to 5B verified storage, and result evidence permit 5C derivative registration.

The smallest new adapter is a provider-neutral `GalleryBinaryAcquisitionPort` implementation backed by `GalleryDurableStorageAdapter.get`. It must require matching opaque adapter key/tenant/reference, bound reads to the validator's maximum, reject metadata mismatch or malformed reads, expose bytes as bounded chunks, and return redacted acquisition evidence. It must contain no R2 SDK import, bucket, endpoint, credential, path, or URL. The existing validator remains the only hash/PNG authority.

## 5. PROVENANCE CHAIN

The immutable target chain is:

`source GalleryAsset` and its exact master/version
→ source ingestion and source `VALID` binary validation
→ immutable `GalleryTransformationOperation` with canonical recipe/version/fingerprint
→ `ENGINE_SUCCEEDED` execution with input/output evidence and engine/version/limit snapshot
→ linked 5B `VERIFIED` output storage operation, reference, receipt, observed metadata, and evidence
→ output storage-linked ingestion attempt
→ output `VALID` Binary Validation evidence
→ immutable derivative-registration record
→ `GalleryDerivative` and output `GalleryAsset`.

Existing links cover transformation-to-source validation, execution-to-transformation, output-storage-to-execution, ingestion-to-storage, and validation-to-ingestion. They do not yet provide an immutable, unique output-validation-to-derivative registration link, and the current execution source context does not require a persisted source `GalleryAsset`. 5C must close both gaps rather than reconstructing provenance from a filename, key, mutable current version, or caller assertion.

## 6. DERIVATIVE REGISTRATION MAP

Existing `PrismaGalleryRepository.createDerivative` and `registerGalleryAsset` establish tenant/master/version lineage and immutable derivative/asset rows, but their generic provenance evidence cannot prove transformation-output provenance. 5C should add one transactional registration service that:

1. Resolves the exact source asset through the transformation's source-validation ingestion and requires a persisted same-tenant source `GalleryAsset` at the declared master/version.
2. Resolves the exact `ENGINE_SUCCEEDED` execution, linked `VERIFIED` output storage, output ingestion, and output `VALID` validation chain.
3. Creates one `GalleryTransformationDerivativeRegistration`, one `GalleryDerivative`, and one `METHOD_DERIVATIVE` output `GalleryAsset` in one database transaction.
4. Replays an identical registration from immutable stored identity; changed material conflicts; a concurrent winner is reloaded and returned only if exact.

The output asset must use the source design, edition, master, and exact immutable master-version reference, plus a distinct derivative ID and asset ID. It takes checksum/count/MIME/reference only from validated output evidence and verified storage. It creates no rights assessment, consent, compatibility, qualification, editor eligibility, publication, storefront availability, provider qualification, or Commerce authority. Existing master-version supersession does not rewrite the registration: it remains bound to the historical exact version; a replacement source needs a new transformation/output/registration chain.

## 7. FAILURE / RESUME MODEL

| Durable state | Truthful 5C behavior |
|---|---|
| Storage `VERIFIED`, output validation absent | Register/replay the one output ingestion attempt, then register Shift 3 validation. |
| Output validation `PENDING` | Resume only through the existing validation operation; do not create a second validator. |
| Output validation terminal non-`VALID` | Stop. Never register derivative/asset. |
| Output validation `VALID`, registration absent | Register derivative, output asset, and provenance record in one transaction. |
| Registration transaction fails or process crashes before commit | No partial derivative/asset/provenance survives; exact replay retries registration. |
| Response loss after registration | Unique operation/fingerprint and unique successful execution/output validation linkage reload the winner. |
| Concurrent registration or stale CAS | One transaction wins; loser reads the exact immutable winner or returns typed conflict/stale result. |
| Tenant crossover, wrong execution, storage, validation, or source lineage | Fail closed before registration. |
| Source master version later superseded | Existing registration remains historical; it is never silently rebound to current. |

Do not invent a distributed transaction across R2 read, validation, and PostgreSQL. Storage and validation are independently durable stages; derivative registration is the only transaction joining new lineage rows.

## 8. DATABASE / MIGRATION MAP

Existing tables are insufficient for immutable output-validation-to-derivative provenance. Add one ordered migration after `20260908005000_gallery_transformation_output_storage`, proposed as `20260908006000_gallery_transformation_derivative_registration`.

Proposed model: `GalleryTransformationDerivativeRegistration` with composite primary key `(tenantId, id)`; tenant-local `operationId` and `requestFingerprint` unique keys; immutable foreign-key columns for `sourceAssetId`, `transformationExecutionId`, `outputStorageOperationId`, `outputIngestionAttemptId`, `outputValidationId`, `derivativeId`, and `assetId`; source and output master/version identity; immutable provenance; and `createdAt`.

Use tenant-qualified restrict-delete foreign keys to `GalleryAsset` for source/output identity, `GalleryTransformationExecution`, `GalleryStorageOperation`, `GalleryIngestionAttempt`, `GalleryBinaryValidation`, and `GalleryDerivative`. Add uniqueness for tenant plus execution, output storage operation, output ingestion attempt, output validation, derivative ID, and asset ID so one successful execution/output cannot register uncontrolled derivative variants. The exact collection of single-link unique constraints should be chosen only if all values are non-null; this registration is successful-completion history and should not have nullable stage links.

The insert trigger must require: source asset matches the transformation's source validation/ingestion lineage; execution is `ENGINE_SUCCEEDED`; output storage is `VERIFIED`, linked to that execution, and exact output metadata matches; output ingestion is linked to that storage and exact metadata; output validation is `VALID` PNG and exact metadata matches; derivative/output asset share the source tenant/master/version/design/edition; and output asset is `METHOD_DERIVATIVE` with the new derivative ID. A history trigger must reject update/delete. No old migration changes are needed.

## 9. SECURITY / TENANT MAP

5C must preserve these controls:

- Authorization remains `custom-shop.operate` plus tenant-qualified composite keys and foreign keys.
- Input acquisition accepts only the persisted output ingestion's adapter key/reference; no arbitrary network resource, filesystem path, URL, raw R2 key, or caller bytes.
- The adapter verifies opaque identity/metadata and gives the existing validator bounded bytes; Shift 3 independently checks streamed hash/count/PNG facts.
- Registration resolves every link from PostgreSQL and rejects missing/mismatched output storage, validation, execution, source asset, master/version, or tenant.
- Provider details and credentials remain only in the R2 adapter. No credential or provider receipt identifier belongs in Gallery canonical provenance.
- The registration service must not call rights, qualification, eligibility, publication, provider, or Commerce APIs.
- There is no background copy, output rewrite, replication, provider discovery, or automatic retry loop.

Concrete gap Medium must close: `GalleryDurableStorageAdapter` currently returns bytes through `get`, but no neutral implementation adapts it to `GalleryBinaryAcquisitionPort`; and no immutable registration table currently binds output `VALID` evidence to a derivative/asset.

## 10. TEST HARNESS MAP

Create one focused PostgreSQL suite/config, proposed as `tests/unit/gallery-transformation-derivative-registration.postgres.integration.test.mjs` and `vitest.gallery-transformation-derivative-registration-postgres.config.ts`. Reuse the Shift 5B `DeterministicGalleryDurableStorageAdapter`, Shift 3 PNG/CRC fixtures and deterministic acquisition patterns, `PrismaGalleryStorageIngestionBridge`, `GalleryBinaryValidationService`, and two-client concurrency setup.

Minimum focused coverage:

- VERIFIED output storage → output `VALID` PNG → derivative/output asset registration.
- Invalid PNG, read-back/hash/count/MIME mismatch, unverified storage, wrong tenant, wrong transformation/execution, missing source provenance, and missing output provenance.
- Exact replay, changed material conflict, concurrent registration, response loss after registration, validation `VALID` followed by registration failure, and crash/resume boundaries.
- Direct SQL spoof/mutation/delete, stale version, cross-tenant linkage, and historical source-version supersession.
- Proof that registration produces no rights, compatibility, qualification, editor eligibility, publication, or Commerce row.
- Source/schema scan proving R2 SDK/configuration remains outside neutral/Gallery domain.

Focused command:

`npx.cmd vitest run --config vitest.gallery-transformation-derivative-registration-postgres.config.ts`

Integrated command must add the new focused file to the current 14-file 157-test regression:

`npx.cmd vitest run tests/unit/gallery-transformation-derivative-registration.postgres.integration.test.mjs tests/unit/gallery-transformation-output-storage.postgres.integration.test.mjs tests/unit/gallery-transformation-execution.postgres.integration.test.mjs tests/unit/gallery-transformation.postgres.integration.test.mjs tests/unit/gallery-binary-validation.postgres.integration.test.mjs tests/unit/gallery-storage-shift2.postgres.integration.test.mjs tests/unit/gallery-storage.postgres.integration.test.mjs tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs`

## 11. COMMAND DEFECT SCRUB

**11 material corrections.**

1. Do not rerun or treat the historical 157/157 result as a current 5C test result; it is the preserved baseline.
2. Do not feed 5B bytes directly to a new validator; create storage-linked output ingestion then reuse Shift 3.
3. Do not duplicate PNG parsing, CRC, hash, count, or terminal-validation logic.
4. Do not treat `GalleryDurableStorageAdapter.get` itself as `GalleryBinaryAcquisitionPort`; add a bounded neutral adapter.
5. Do not use a raw R2 key, bucket, URL, or provider receipt as Gallery asset identity or provenance.
6. Do not assume 5A source validation proves a persisted source `GalleryAsset`; 5C must require it for derivative lineage.
7. Do not use `createDerivative` plus `registerAsset` alone as transformation provenance; add immutable registration linkage and database guard.
8. Do not use `GalleryIngestionService` completion for transformed output; it can create assets before output Binary Validation. Use only the storage-ingestion bridge to create the validation input.
9. Do not require impossible atomicity across R2 GET, validation, and registration; use durable stage replay and one final registration transaction.
10. Do not reintroduce the R2 key into neutral orchestration; request/registry keys are opaque.
11. Do not grant downstream rights, qualification, eligibility, publication, provider, or Commerce authority as a side effect.

## 12. SAFE-LANDING DECISION

**SAFE LANDING — PASS.** 5A supplies immutable execution output evidence, 5B supplies verified durable output, and Shift 3 already supplies the bounded validation state machine. The remaining work is bounded: one neutral acquisition adapter, output bridge orchestration, one immutable registration model/migration/service, focused adversarial tests, and the extended regression. It is one coherent Sol Medium shift and does not need a split.

## 13. OWNER DECISIONS

**NONE.** The approved Sharp dependency, R2 adapter direction, provider-neutral boundary, A–E lineage semantics, Storage 1–2 lifecycle, Shift 3 validator, Shift 4 operation, 5A execution, and 5B durable storage are sufficient. Live credentials/resources, production migration, deployment, qualification, publication, provider qualification, and Commerce remain outside 5C.

## 14. EXACT SOL MEDIUM STARTING POINT

Implement only this staged route:

`ENGINE_SUCCEEDED execution` → resolve linked `VERIFIED` output storage → bridge one output ingestion candidate with exact source master/version and new derivative/asset IDs → acquire through a neutral durable-storage acquisition adapter → `GalleryBinaryValidationService.validate` → require terminal `VALID` PNG → transactionally create immutable transformation-derivative registration, `GalleryDerivative`, and `METHOD_DERIVATIVE` output asset → exact replay of the stored registration.

Start from `lib/gallery/durable-storage.ts`, `lib/gallery/binary-validation.ts`, `lib/gallery/storage-ingestion-bridge.ts`, `lib/gallery/prisma-repository.ts`, `lib/gallery/repository.ts`, and `prisma/schema.prisma`. Preserve the 5B adapter boundary and reuse the exact integrated command above. Stop before rights, qualification, eligibility, publication, provider qualification, Commerce, UI, deployment, and production data.

TRANSFORMATION SHIFT 5C PREFLIGHT — PASS
SOL MEDIUM SHIFT 5C — READY
SAFE LANDING — PASS
COMMAND DEFECT SCRUB — 11
CURRENT INTEGRATED BASELINE — 157/157 PASS
CURRENT MIGRATION BASELINE — 20
5B — PASS AND PRESERVED
OWNER INTERVENTION — NONE
