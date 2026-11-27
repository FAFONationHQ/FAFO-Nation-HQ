# Asset / Gallery Pipeline — Transformation Shift 5 Preflight

## 1. RESULT

**PASS as a read-only preflight; SPLIT REQUIRED for implementation.** The existing A–E, Storage 1–2, Binary Validation 3, and Transformation 4 foundations are coherent, but they deliberately stop before the two capabilities Shift 5 needs: a provider-neutral byte read/write implementation and a declared image-engine dependency. One Medium shift cannot truthfully claim durable transformed output and derivative registration until those dependencies are resolved.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- Shift 4 evidence exists at `docs/readiness/asset-gallery-transformation-shift-4.md`.
- Shift 4 module, focused suite/config, and migration `20260908003000_gallery_transformation_operation_foundation` exist.
- Current dirty inventory matches the protected completed Storefront, Editor, A–E, Storage 1–2, Binary Validation 3, and Shift 4 work. No Shift 5 implementation files or unexpected mutation were found.
- `npx.cmd prisma migrate status` reports exactly 17 migrations and an up-to-date disposable schema: `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`.
- The latest integrated evidence remains 12 files and 129/129 tests passing. This preflight did not run that suite, modify application code, schema, migrations, tests, providers, credentials, or production data.

## 3. SHIFT-4 ENGINE CONTRACT MAP

`lib/gallery/transformation.ts` defines `GalleryTransformationOperation` and `PrismaGalleryTransformationRepository`. The Prisma model is `GalleryTransformationOperation` in `prisma/schema.prisma` and persists `(tenantId, id)`, tenant-local `operationId`, `requestFingerprint`, `validationId`, `recipeVersion`, `recipeFingerprint`, `canonicalRecipe`, `state`, `version`, provenance, and timestamps.

The sole persisted state is `REGISTERED` at version zero. `compareAndRead` is the present tenant-scoped CAS precondition. The migration trigger rejects every update and delete; Shift 4 intentionally exposes no lifecycle transition function. Registration requires the exact tenant-qualified `GalleryBinaryValidation` row to be persisted `VALID`.

The recipe is the frozen `gallery-transformation-recipe/v1` / `CAPABILITY_PIPELINE` snapshot. `canonicalizeGalleryTransformationRecipe` recursively canonicalizes object keys, preserves array order, and creates `recipeFingerprint`. Request identity hashes tenant, validation ID, recipe version/fingerprint, exact provenance fields, and creation time. P2002 recovery reloads by operation ID and then fingerprint.

The type-only engine boundary is `GalleryTransformationEngine`: `GalleryTransformationEngineCapabilities` supplies engine key, engine version, supported recipe versions, and capabilities; `GalleryTransformationEngineRequest` supplies tenant/operation/validation identity, input checksum and byte count, canonical recipe, engine declaration, limits, and `AbortSignal`. Result categories are `SUCCEEDED`, `UNSUPPORTED_CAPABILITY`, `UNCERTAIN`, `FAILED`, and `CANCELLED`. Shift 5 must reuse these identities and recipe snapshot exactly, without redesigning Shift 4.

## 4. EXECUTION LIFECYCLE MAP

Shift 4 does not define sufficient states for execution. `REGISTERED` is the only current truthful state, and the database trigger makes it immutable. Shift 5 therefore requires an additive execution lifecycle and a replacement/additive transition guard; it must not mutate the existing operation material or treat an engine call as success.

The smallest truthful staged lifecycle is:

`REGISTERED → CLAIMED → ENGINE_SUCCEEDED | FAILED | UNCERTAIN`, followed by separate durable output-storage and output-validation stages. `ENGINE_SUCCEEDED` only means bounded engine work returned bytes and exact output evidence; it must not mean a registered derivative, qualification, eligibility, or publication. `FAILED` and `UNCERTAIN` are terminal for an execution attempt. A crash, timeout, cancellation, lost response, or unconfirmed external write is `UNCERTAIN`, never success. A retry needs a new tenant-local attempt identity linked to the immutable operation and must not reuse an uncertain attempt as proven output.

CAS must protect claim, engine outcome recording, storage linkage, validation linkage, and derivative-registration linkage. Claim occurs before invoking the engine. The durable claim and later outcome recording can be database transactions; byte acquisition, processing, and storage I/O cannot.

## 5. AUTHORITATIVE INPUT BYTE PATH

The exact source path is:

`GalleryTransformationOperation.validationId` → `GalleryBinaryValidation` (`VALID`) → `ingestionAttemptId` → `GalleryIngestionAttempt.storageOperationId` → `GalleryStorageOperation` (`VERIFIED`) → `adapterKey`, `storageReference`, observed checksum, observed byte count, receipt, and verification evidence.

`PrismaGalleryBinaryValidationRepository.getAuthoritativeInput` already rechecks the storage-linked ingestion lineage and returns the exact storage operation, adapter key, storage reference, checksum, and byte count. `GalleryBinaryValidationService.validate` consumes `GalleryBinaryAcquisitionPort.acquire` as a bounded async byte stream.

However, the only implementation is `DeterministicGalleryBinaryAcquisitionPort`, a test double. `GalleryStoragePort` has only `inspect`; it has no read method. Shift 5 needs one provider-neutral, server-only acquisition implementation that fulfills the existing acquisition port from the exact adapter key/reference and streams bytes under the existing limit and abort contract. It must verify the stream checksum and byte count against the authoritative validation input before giving it to an engine. No storage-provider choice is encoded here.

## 6. ENGINE IMPLEMENTATION MAP

The application has no declared image-processing dependency. `package.json` declares Next, React, Prisma, MapLibre, Stripe, and related development tooling; it does not declare `sharp`, Jimp, Canvas, or PNGJS. `sharp@0.35.3` happens to resolve from `node_modules` because it is transitive to MapLibre. Depending on that transitive install would make the application contract unstable and is not safe.

The runtime is Node `v24.18.0`; the physically resolved Sharp binary reports Sharp 0.35.3 with libvips 8.18.3, and its package supports Node 20.9+. It could technically decode and encode PNG, JPEG, WebP, GIF, AVIF, and TIFF, but it is not an approved direct dependency. Existing Binary Validation 3 only accepts a structurally complete PNG as `VALID`; its JPEG/GIF/WebP detection is classification, not output validation.

Deterministic processing requires an exact declared engine version, a narrow capability whitelist matching `CAPABILITY_PIPELINE`, fixed encoder options, metadata stripping/orientation policy, bounded pixel count, input/output byte ceilings, timeout/abort behavior, and redacted engine faults. The first actual engine choice and direct dependency change are owner decisions. A hand-written reference processor is not recommended: it would either be non-production image handling or silently invent codec/security policy.

## 7. OUTPUT STORAGE MAP

Reuse `GalleryStorageOperation` and `PrismaGalleryStorageRepository` as durable storage truth. Its `register`, `verify`, `markUncertain`, `fail`, `markOrphaned`, and `requestCleanup` methods already provide tenant qualification, request fingerprints, replay, CAS, verified receipts, uncertainty, failure, orphan cleanup, and immutable terminal history. The bridge in `lib/gallery/storage-ingestion-bridge.ts` creates one tenant-scoped ingestion attempt only from matching `VERIFIED` storage receipt metadata.

The storage persistence machinery cannot be reused directly for transformed bytes because `GalleryStoragePort` only inspects an existing object. There is no upload/write port, no concrete adapter, and no recovery lookup for a write after response loss. Shift 5 must add a provider-neutral server-side write contract with an idempotency key derived from the execution attempt/output-storage operation identity and material output metadata. It should then use the existing storage repository and bridge, rather than a transformation-specific storage table.

## 8. OUTPUT VALIDATION MAP

`GalleryBinaryValidationService.validate` plus `PrismaGalleryBinaryValidationRepository` is the sole validator to reuse. It registers a tenant-qualified PENDING validation, streams through `GalleryBinaryAcquisitionPort`, hashes bytes, checks byte count, detects PNG/JPEG/GIF/WebP, parses PNG structure and CRCs, records dimensions, alpha/color-model facts, validator version, bounded limits, acquisition evidence, and terminal evidence. Only `VALID` means complete PNG evidence; all other terminal states fail closed.

Output can use this validator unchanged after durable output storage is `VERIFIED` and is bridged to a new storage-linked `GalleryIngestionAttempt`. Shift 5 must not add a second output validator. The output validation operation ID and fingerprint should use the existing validation rules, with its new output-ingestion attempt as the authoritative identity.

## 9. DERIVATIVE REGISTRATION MAP

The existing lineage authority is `GalleryDerivative` and `GalleryAsset`, exposed by `PrismaGalleryRepository.createDerivative` and `registerAsset`. A derivative is tenant-scoped and bound to `(masterId, masterVersion)`; an asset carries an `EditorAssetIdentity`, role, checksum, MIME type, byte size, storage reference, provenance, and the same master version. A `METHOD_DERIVATIVE` asset requires a derivative ID. Existing foreign keys protect tenant/master/version/derivative relationships.

That current API is insufficient to prove a transformed output's source relationship: `GalleryDerivativeRecord.provenance` is only generic evidence, and neither derivative nor asset carries a transformation-operation, output-storage-operation, or output-validation reference. Shift 5 must add an immutable source/provenance linkage before registering a transformed derivative. The minimum chain remains: authoritative source asset/version; execution attempt with exact immutable recipe; verified output storage receipt; output binary validation `VALID`; then derivative and output asset registration in one database transaction.

Derivative registration must not invoke `recordRights`, `recordQualification`, compatibility, editor eligibility, publication, product binding, provider qualification, or Commerce. Existing rights and qualification records are independent services and require separate explicit calls.

## 10. PARTIAL-FAILURE / RECOVERY MAP

Only local database state changes can share a transaction. Engine acquisition/execution and external storage writes must sit between durable stages. A resumable chain is required:

1. CAS claim an execution attempt.
2. Acquire and verify the exact validated input; run the declared engine under limits.
3. Persist engine outcome evidence. On timeout, cancellation, crash, response loss, or ambiguous engine result, record `UNCERTAIN`.
4. Register output storage operation before write; after an ambiguous write, mark it `UNCERTAIN` and use its provider-neutral inspection/recovery seam. A discovered untracked object becomes `ORPHANED` then `CLEANUP_PENDING`, not verified output.
5. Verify storage receipt, bridge output ingestion, and validate with Shift 3.
6. In one transaction, link valid output evidence and register derivative plus asset exactly once.

A crash after storage but before validation resumes from the verified storage operation and bridge. A crash after validation but before derivative registration resumes from the immutable `VALID` output validation. Duplicate derivative registration requires a tenant-local unique execution/output identity in the new provenance linkage. An uncertain engine attempt cannot be silently retried as success; it needs a separately identified retry/reconciliation path.

## 11. IDEMPOTENCY / REPLAY MAP

The immutable transformation operation already owns request identity: exact duplicate registration reloads it; changed recipe under the same operation ID is `IDEMPOTENCY_CONFLICT`.

- Execution attempt: new tenant-local operation/attempt identity linked to the existing transformation operation; fingerprint must bind operation, engine key/version/capabilities, resource-limit snapshot, and attempt purpose. Do not repeat the recipe fingerprint.
- Output storage: reuse `GalleryStorageOperation.operationId` and its existing material request fingerprint. Bind it to the execution attempt, declared output metadata only when known, immutable provenance, and creation time.
- Output validation: reuse `GalleryBinaryValidation.operationId` and request fingerprint against the bridged output ingestion attempt.
- Derivative registration: needs one new uniqueness rule over tenant plus immutable successful execution/output identity, not a second free-form recipe fingerprint.

Replay chain: (A) exact duplicate returns the existing operation or attempt; (B) lost response after engine success reloads durable engine outcome and proceeds to output storage; (C) lost response after storage success reconciles its storage operation/receipt before validating; (D) lost response after validation success reloads the immutable output validation; (E) lost response after derivative registration reloads the unique derivative/output linkage; (F) changed recipe under an existing operation identity remains a typed conflict before execution.

## 12. RESOURCE / SECURITY LIMITS

Existing engineering defaults are Binary Validation 3's 25 MiB input maximum, 64-byte probe, and 10-second timeout. They are validation limits, not yet an owner-approved transformation resource policy. The Shift 4 engine seam carries `maxInputBytes`, `maxOutputBytes`, and `timeoutMs`, but persists no limit snapshot.

Shift 5 needs an explicit, immutable execution-limit snapshot: input/output byte ceilings, width/height/pixel ceiling, decoder page/frame limit, memory/concurrency ceiling, timeout, fixed allowed output PNG, metadata/orientation handling, and a whitelist mapping each recipe capability to declared engine support. It must retain recipe path/URL/shell/credential prohibitions, tenant-scoped authorization, `AbortSignal`, redacted engine errors, and evidence without credentials. Numeric transform limits remain engineering defaults until owner policy supplies a different value.

## 13. DATABASE / MIGRATION MAP

Schema growth is required. The next additive migration must sort after `20260908003000_gallery_transformation_operation_foundation`; use a later `2026090800xxxx_...` prefix after checking the then-current migration list.

The minimum persistence is an append-only tenant-scoped execution-attempt model, not mutable Shift 4 material. It needs composite tenant identity, tenant-local attempt/operation identity, transformation-operation foreign key, state/version, engine key/version/capability snapshot, resource-limit snapshot, immutable provenance, claimed/completed timestamps, typed failure/uncertainty evidence, and unique replay identity. It also needs nullable, tenant-qualified links to existing output storage operation and output binary validation, plus an immutable successful-output/derivative linkage or equivalent unique provenance table.

Foreign keys must be restrict-delete/update, identities and snapshots immutable, and trigger guards must permit only declared CAS transitions. Index tenant plus transformation operation/state/timestamps and each output linkage. The Shift 4 trigger must be deliberately replaced or extended only to permit a versioned lifecycle reference; its recipe and input identity remain immutable. No new provider, credential, rights, qualification, eligibility, publication, or Commerce table is warranted.

## 14. TEST HARNESS MAP

- Shift 4: `vitest.gallery-transformation-postgres.config.ts` and `tests/unit/gallery-transformation.postgres.integration.test.mjs`.
- Shift 3: `vitest.gallery-binary-validation-postgres.config.ts` and `tests/unit/gallery-binary-validation.postgres.integration.test.mjs`.
- Shift 2: `vitest.gallery-storage-shift2-postgres.config.ts` and `tests/unit/gallery-storage-shift2.postgres.integration.test.mjs`.
- Shift 1: `vitest.gallery-storage-postgres.config.ts` and `tests/unit/gallery-storage.postgres.integration.test.mjs`.
- A–E: `tests/unit/gallery-checkpoint-a.test.mjs`, `gallery-checkpoint-b.postgres.integration.test.mjs`, `gallery-checkpoint-c.postgres.integration.test.mjs`, `gallery-checkpoint-d.postgres.integration.test.mjs`, and `gallery-checkpoint-e.adversarial.postgres.integration.test.mjs`.
- Fixtures: `DeterministicGalleryBinaryAcquisitionPort`, `DeterministicGalleryStoragePort`, streamed PNG/CRC fixtures, storage receipts, bridge contexts, and two-`PrismaClient` race patterns.
- Disposable database: `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`.

Medium must cover engine success and byte-for-byte deterministic repeat; engine failure; timeout/cancellation/uncertainty; invalid authoritative input; storage failure after engine bytes; output validation failure; response loss/crash between every durable stage; concurrent execution; checksum mismatch; derivative before output `VALID`; duplicate derivative registration; changed-recipe conflict; stale CAS; tenant crossover; direct SQL transition bypass; and proof that no rights, qualification, publication, or eligibility changes occur.

The current integrated command is:

`npx.cmd vitest run tests/unit/gallery-transformation.postgres.integration.test.mjs tests/unit/gallery-binary-validation.postgres.integration.test.mjs tests/unit/gallery-storage-shift2.postgres.integration.test.mjs tests/unit/gallery-storage.postgres.integration.test.mjs tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs`

## 15. COMMAND DEFECT SCRUB

**12 corrections required.**

1. Do not assume Shift 4 has executable states; it has immutable `REGISTERED` only.
2. Do not mutate Shift 4's operation record; add execution-attempt truth and guarded transitions.
3. Do not equate engine invocation or engine bytes with derivative success.
4. Do not use `GalleryStoragePort` as a read or write API; it only inspects.
5. Do not treat the deterministic acquisition port as production storage access.
6. Do not depend on transitive `sharp`; it is absent from application dependencies.
7. Do not create transformation-specific output storage or a second binary validator.
8. Do not feed output directly to validation; first use verified storage and the existing storage-ingestion bridge.
9. Do not use existing derivative registration alone as source/execution provenance; add immutable linkage and uniqueness.
10. Do not assume distributed atomicity across engine and storage I/O; persist resumable staged truth.
11. Do not retry uncertain engine/storage work as proven success.
12. Do not grant rights, qualification, compatibility, eligibility, publication, provider qualification, or Commerce authority while registering output.

## 16. SAFE LANDING ASSESSMENT

**SAFE LANDING — SPLIT REQUIRED.** The requested one-shift scope spans unresolved engine selection, missing byte I/O ports, a new durable execution lifecycle, output storage recovery, output validation linkage, and derivative provenance. It cannot be honestly implemented as one coherent Medium package without inventing provider or engine policy.

Recommended smallest dependency-ordered split:

1. **Shift 5A — execution and I/O foundation:** owner chooses the direct image-engine dependency and durable adapter direction; add provider-neutral read/write port contracts, append-only execution-attempt lifecycle, limits, CAS, recovery, and adversarial persistence tests. No derivative registration.
2. **Shift 5B — deterministic execution through validated output:** implement the owner-approved engine and concrete adapter, create verified output storage, bridge it, and reuse Binary Validation 3. Stop at `VALID` output evidence.
3. **Shift 5C — derivative provenance registration:** add immutable execution/output linkage and register derivative plus asset exactly once, with rights/qualification/publication still separate.

## 17. CORRECTIONS FOR SOL MEDIUM

Use Shift 5A only after the owner resolves the direct engine dependency and durable adapter direction. Reuse the existing transformation recipe, validation identity, storage operation persistence, storage bridge, and binary validator. Keep external byte work outside database transactions. Treat every unresolved external outcome as uncertainty and use explicit retry/reconciliation identities. Do not package 5B or 5C into the same Medium shift.

## 18. OWNER DECISIONS, IF ANY

Owner decisions are required before actual Shift 5 execution: the direct image-engine dependency/version and the durable storage adapter/provider direction. The current transitive Sharp installation and deterministic test ports are insufficient authority. Transform recipe business semantics, production qualification, compatibility, editor eligibility, publication, and provider qualification remain future decisions.

## 19. READY-TO-EXECUTE SUMMARY

The repository is mechanically ready to implement the smaller Shift 5A foundation once those two dependency decisions are supplied. It is not ready for the originally combined execution-to-derivative package. This preflight stops here; no Shift 5 implementation was performed.

TRANSFORMATION SHIFT 5 PREFLIGHT — PASS
SOL MEDIUM SHIFT 5 — NOT READY
SAFE LANDING — SPLIT REQUIRED
COMMAND DEFECT SCRUB — 12
OWNER INTERVENTION — DIRECT IMAGE-ENGINE DEPENDENCY AND DURABLE STORAGE ADAPTER/PROVIDER DIRECTION REQUIRED
