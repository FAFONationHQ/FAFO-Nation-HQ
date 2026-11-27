# ASSET / GALLERY PIPELINE
# POST-A–E STORAGE / INGESTION / TRANSFORMATION
# IMPLEMENTATION READINESS PACKAGE

## 1. RESULT

**READY.** Owner intervention is **NONE** for the first two implementation shifts. The current closed A–E package supplies a usable authority and ingestion boundary. The next work needs new operational truth; it must not reinterpret Gallery identity, rights, qualification, eligibility, approval, publication, or Commerce authority.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- A–E closure report is present. Its final integrated regression is 86/86 PASS and its adversarial suite is 7/7 PASS.
- The worktree is intentionally dirty with the protected A–E/editor/storefront work. This reconnaissance made no application, schema, migration, test, dependency, configuration, credential, database, or provider change. This document is the sole new file.

## 3. EXISTING INTERFACES

### Storage-neutral port

`GalleryStorageMetadataPort` in `lib/gallery/ingestion.ts` has exactly one method:

```ts
inspect(storageReference: string): Promise<GalleryIngestionValidation>
```

`GalleryIngestionValidation` returns the same opaque `storageReference`, checksum, MIME type, byte size, validation time, and evidence reference that D later persists. It does not write, retrieve, delete, sign, list, or authorize binary objects. There is no implementation or call site. This is sufficient as a post-write metadata inspection seam, but insufficient for a real first adapter because it cannot represent upload initiation, provider idempotency, an uncertain write, a receipt, object version, or cleanup.

### Ingestion attempt

`PrismaGalleryIngestionRepository` owns `register`, `get`, `startProcessing`, `fail`, and `complete`. Registration requires a complete `GalleryAssetRecord`: exact tenant/design/edition/master/version/derivative/asset identity, role, checksum, MIME type, positive byte size, opaque reference, provenance, and creation time. The request fingerprint includes all material fields. The durable attempt is tenant-scoped, has a tenant-local operation ID, retry lineage, CAS version, immutable terminal outcome, and `REGISTERED -> PROCESSING -> COMPLETED|FAILED` state machine.

Completion only accepts validation identical to the stored reference/checksum/MIME/size. It creates or proves an exactly matching logical asset in the same PostgreSQL transaction, then links the completed attempt. A storage success therefore remains operational evidence; it creates no rights, qualification, eligibility, approval, publication, or provider authority.

### Logical asset, derivative, and lineage

`GalleryAssetRecord` is immutable and contains the logical asset ID, exact master version, optional derivative ID, binary metadata, opaque storage reference, and provenance. `GalleryDerivativeRecord` is an immutable lineage node bound to one exact master version. `PrismaGalleryRepository.createDerivative` is the existing authority boundary for adding one. `registerGalleryAsset` / `registerAsset` is the only logical-asset registration boundary.

All links are tenant-qualified and delete-restricting. A checksum is indexed but deliberately non-unique. The database and E hardening prevent a provider reference, a checksum, or a derivative from silently becoming canonical identity.

### Eligibility authority

Rights and qualification are separate append-only assessment records. `GalleryEligibilityService` computes from current exact-context evidence. Operational storage, integrity verification, and transformation may produce provenance, but may not write these assessment records or infer any affirmative result.

## 4. GAP ANALYSIS

| Need | Present | Missing and consequence |
|---|---|---|
| Durable external storage lifecycle | Opaque reference and metadata on a completed candidate | No storage-operation/receipt record; no pending, uncertain, verified, orphaned, or cleanup truth. |
| Real adapter | Metadata inspection interface only | No write, object-existence, receipt, idempotency-key, or best-effort cleanup contract. |
| Binary integrity | Equality of asserted registration metadata and supplied validation | No independently observed bytes, signature/type check, byte ceiling, zero-byte check, extension policy, or malformed-media classification. |
| Transformation | Immutable derivative row and logical asset registration | No transformation request/attempt, recipe/version, source/output fingerprints, output persistence, or failure/retry history. |
| Retrieval readiness | Exact logical asset and lineage can be read | No representation selection, verified retrieval reference, dimensions, availability state, or access-serving boundary. |

The material architectural gap is intentional: D begins only after a complete opaque reference and asserted metadata exist. A real write can succeed while the caller loses the response, or a database transaction can fail after an external write. That distributed boundary cannot be made atomic with PostgreSQL and must be modeled explicitly before a provider is connected.

## 5. TRUTH OWNERSHIP

| Truth | Authoritative owner | Rule |
|---|---|---|
| Storage receipt / external object outcome | New operational storage-operation/receipt model plus adapter observation | Never canonical Gallery identity; uncertain is not verified. |
| Binary integrity | New structural-verification result attached to storage receipt | Structural validity only; never qualification. |
| Transformation execution | New transformation-attempt model | Output is operational provenance, not approval. |
| Derivative | Existing `GalleryDerivative` through `createDerivative` | Exact master-version child only. |
| Logical asset | Existing `GalleryAsset` through `registerGalleryAsset` | Immutable logical identity; checksum/reference do not merge identity. |
| Rights | Existing `GalleryRightsAssessment` | Affirmative, exact, current evidence only. |
| Qualification | Existing `GalleryQualification` | Exact context only. |
| Eligibility | Existing `GalleryEligibilityService` | Computed from current evidence; no storage/transformation shortcut. |
| Publication | No current owner in this package | Remains out of scope. |

## 6. STORAGE ADAPTER REQUIREMENTS

The future adapter must be behind a Gallery-owned port, with provider-neutral input and output types. Its first useful capabilities are: create/idempotently resume a storage operation using a caller-supplied opaque operation ID; accept bytes or a controlled stream; return an opaque object reference plus immutable provider receipt/version when available; inspect existence and observed metadata; and request best-effort cleanup by opaque reference.

Provider details such as bucket/container, region, account, endpoint, ETag semantics, signed URLs, SDK errors, and retention APIs remain private to the adapter. They may be stored only as redacted operational receipt/provenance fields when needed for reconciliation. They must never replace `assetId`, design/master/version/derivative identity, rights/qualification evidence, or editor eligibility.

Configuration should select an adapter through a server-only composition seam. There is no authorized vendor decision in this repository. The first contract must therefore have a deterministic fake adapter and no provider SDK. A provider adapter must normalize provider errors into the storage-operation failure vocabulary and accept only opaque references outside its implementation.

## 7. BINARY INTEGRITY REQUIREMENTS

First production-safe checks, after a durable object is observable, are: positive bounded byte size; allowlisted declared and observed MIME families; magic/signature inspection where supported; expected-versus-observed checksum; extension treated as non-authoritative metadata; zero-byte rejection; and a clear unsupported/malformed result. The checksum algorithm must be explicit and verified from observed bytes, not trusted from a browser or callback.

Dimensions, format decoding, EXIF policy, decompression-bomb limits, and animated/multi-frame policy require an image-processing boundary. They are not needed to create the receipt foundation and must not be represented as qualification. Malware scanning, content moderation, and production suitability are separate hooks; their absence keeps a binary unavailable for customer/editor retrieval.

## 8. SECURITY / THREAT MODEL

| Control | Disposition | Boundary |
|---|---|---|
| Server-side tenant/authorization check and opaque operation ID | Build in first storage slice | Before issuing or accepting any operation. |
| Byte-size ceiling, MIME allowlist, zero-byte rejection, key/path injection prevention, filename non-authority | Build in first storage slice | Storage request and receipt validation. |
| Tenant namespace or equivalent adapter-enforced partition | Build in first storage slice | The adapter must prove tenant scope without exposing tenant data in public keys. |
| Checksum recomputation and signature/type observation | Build in second slice | Requires actual readable stored bytes. |
| Signed/tokenized client upload access | Hook now / build later | Only if direct browser-to-provider upload is chosen; do not add it to server-mediated first provider work. |
| Malware scanning and quarantine | Hook now / build later | Required before exposing untrusted media; no scanner is installed. |
| Decompression-bomb/image-parser limits, EXIF removal/privacy, quota/rate limiting | Hook now / build later | Must precede general untrusted-image acceptance and public retrieval. |
| Production qualification, editor eligibility, publication | Later and separate authority | Never inferred from the above controls. |

The repository security baseline independently calls for private quarantine, signature/type/size checks, malware scanning, isolated serving, and retention for malicious uploads. The initial storage slice must preserve a non-public, non-retrievable default; it cannot claim a safe public-upload flow.

## 9. TRANSFORMATION LIFECYCLE

Do not add transformation execution in the first storage slice. The minimum later lifecycle is a tenant-scoped immutable transformation request/attempt linked to one verified source logical asset or receipt, a recipe identifier and version, normalized parameters, tool implementation version, source checksum, output checksum, opaque output receipt/reference, timestamps, state/version, and failure reason. A successful attempt may request `createDerivative` and `registerAsset` in one database transaction only after its output receipt is verified.

The source/raw representation, normalized working representation, thumbnail/preview, and production derivative are roles, not substitutes for Design, Production Master, or qualification. A thumbnail cannot become a master; a transformed result is a derivative with exact source/master-version lineage. No customer-facing renderer or retrieval behavior belongs in this lifecycle foundation.

## 10. PROVENANCE / DETERMINISM

The minimum reproducibility tuple for a later transformation is: source logical asset ID, source observed checksum, recipe ID, recipe version, canonicalized parameters, processor implementation/version, output observed checksum, output receipt reference, and recorded time/evidence reference. This is enough to reproduce and diagnose output without prematurely defining a broad media pipeline.

The current `AssetEvidenceReference` may carry authority/evidence references, but it cannot by itself express a storage receipt or recipe. Persist those as operational records; then place their immutable IDs into derivative/asset provenance when registration occurs. Do not overwrite an older receipt, recipe, or output.

## 11. RETRY / RECOVERY / RECONCILIATION

| Failure shape | Authoritative truth | Safe recovery | Access |
|---|---|---|---|
| A. Object exists; DB receipt write fails | External object is possible, database has no verified receipt | Reconcile by the stable storage operation/idempotency key; mark/recover receipt or retain as orphan candidate | Blocked |
| B. DB pending; storage succeeded; response lost | Pending receipt, not verified completion | Inspect by stable operation key/reference; transition through explicit verification | Blocked |
| C. Transform output exists; derivative registration fails | Output receipt exists, derivative does not | Reconcile/replay deterministic registration only after exact output/source match | Blocked |
| D. Derivative registration succeeds; caller response lost | Database lineage/asset is authoritative | Re-read by idempotent operation/request identity; replay response only | Access still governed by A–C |
| E. Cleanup fails after abandonment | Orphan/cleanup-pending operational record | Retain immutable failure and schedule separate reconciliation | Blocked |
| F. Retry races uncertain original | Existing operation state/receipt wins | CAS/idempotency conflict or replay; never issue a second canonical completion | Blocked until one verified outcome |

Retry-safe means replaying the same operation and exact material request. A different source, object reference, checksum, recipe, or parameters requires a new attempt. Manual review is required for contradictory provider observations, failed cleanup after retention policy, or checksum/reference collision. A worker is not part of the first two shifts; the records and stable idempotency keys are the seam for it.

## 12. TENANT ISOLATION

Every storage operation, receipt, verification, transformation attempt, derivative registration, and retrieval request must carry the tenant ID and use tenant-qualified IDs/foreign keys. The adapter must either receive a trusted tenant-scoped namespace/key generated server-side or enforce equivalent tenant authorization internally. Client-provided path/key segments, filenames, and provider references are never trusted routing inputs.

The database must use composite tenant foreign keys from a receipt to its operation and later to an ingestion attempt/asset. Adapter inspection and cleanup must require the tenant-scoped operational ID, not a globally usable provider key. Retrieval later must resolve exact logical asset/representation through Gallery authorization before asking the adapter for a binary.

## 13. DATABASE / MIGRATION PLAN

The first coding shift should add exactly one additive operational model, tentatively named `GalleryStorageOperation` rather than overloading the immutable `GalleryIngestionAttempt`. It is justified because D begins after a storage reference and metadata are known, while real storage needs a durable state before they exist.

Minimum proposed fields: tenant ID; operation ID; idempotency/request fingerprint; state and CAS version; optional opaque object/reference and opaque provider receipt/version; expected and observed checksum/MIME/byte size where known; declared filename as non-authority; validation/evidence JSON; failure code; created/updated/started/verified/failed timestamps; and optional retry-of operation. It owns only external-storage operational truth.

Use a tenant-qualified primary key and tenant-local operation uniqueness, retry self-FK with `RESTRICT`, a state/created index, and any exact reconciliation lookup required by the chosen opaque receipt. Historical terminal rows must be immutable. An additive migration needs a narrow state-history trigger analogous to E, no cascade deletes, no global checksum uniqueness, no provider-specific schema fields, and no mutation of A–E migrations. Do not add a `GalleryAsset` relation until the later bridge can prove an exact verified receipt-to-D registration flow.

The second shift may add a receipt-to-ingestion link only if it is necessary to prove replay/reconciliation. It must explain why the existing D `storageReference` and validation JSON cannot safely carry that association. Transformation entities are deferred until their slice; do not pre-create them.

## 14. CONCURRENCY PLAN

Reuse the proven pattern: a tenant-local operation ID and deterministic material fingerprint for registration/replay; CAS version on state transitions; immutable terminal records; transactionally persisted local state; and exact re-read after response loss. Do not add distributed locks.

Two writers for one storage operation converge on one durable operation. Two callbacks/verification workers race through CAS. A retry cannot replace a pending/verified original; it replays it or returns a state conflict. An external write may occur more than once only if the adapter can prove provider-side idempotency with the same stable operation key; otherwise the database must retain uncertainty and reconcile rather than pretend success. Derivative registration later reuses D's existing exact-asset and terminal-ingestion protections.

## 15. TEST PLAN

| Test class | Evidence | First use |
|---|---|---|
| Pure unit | ID/fingerprint canonicalization, input validation, failure classification, no provider details in canonical records | Slice 1 |
| PostgreSQL integration | tenant FKs, uniqueness, state CAS, immutable terminal history, retry/replay, DB rollback | Slice 1 |
| Storage-adapter contract | deterministic in-memory fake for write/inspect/cleanup, same-operation replay, metadata mismatch, response loss | Slice 1 |
| Provider adapter contract | selected provider sandbox/emulator or narrow test account only after authorization | Slice 2 |
| Transformation fixtures | small safe fixtures, signature/dimension/metadata classification, deterministic recipe fingerprints | Later transformation slice |
| Failure injection | DB failure after write, response loss, duplicate callbacks, cleanup failure, retry race | Slice 1 and Slice 2 |

The first Sol Medium implementation must pass without production storage credentials. It should use real disposable PostgreSQL and a deterministic fake adapter. A provider contract suite must be separately selectable and cannot run against production by default.

## 16. SAFE IMPLEMENTATION SLICES

1. **Storage-operation/receipt foundation.** Add the provider-neutral operational record, state machine, repository/service contract, deterministic fake adapter, and adversarial PostgreSQL tests. Stop before real provider calls, byte decoding, uploads, or integration with D registration.
2. **Provider adapter plus verified-storage bridge.** After Slice 1 passes and an owner chooses a provider/configuration path, implement one server-side adapter, contract tests, observed metadata verification, and the exact bridge that supplies a verified D registration/completion. Stop before image decoding, scanning, transformations, public retrieval, or direct browser upload.
3. **Structural binary-integrity service.** Add content signature/type, byte limits, zero-byte and extension policy, and failure classification. Keep results operational and unavailable pending security hooks. Stop before transformations.
4. **Transformation provenance/attempt foundation.** Add recipe/version and immutable attempt/receipt relations with deterministic output fingerprinting; no image transformation execution.
5. **Controlled transformation execution and derivative registration.** Use verified inputs/outputs, register an exact derivative and logical asset through existing Gallery boundaries, and prove atomic local registration/replay. Stop before retrieval UI or approval.
6. **Adversarial closure and retrieval-readiness validation.** Test orphan/reconciliation paths, tenant isolation, deterministic representations, and the non-authority boundary. It may expose a read-side contract only; no Gallery UI.

## 17. FIRST POST-RESET SOL MEDIUM SHIFT

### Objective

Implement the provider-neutral **durable storage-operation/receipt foundation** that represents external write uncertainty and produces a future verified-input boundary for D, without touching real storage or binary processing.

### Expected files

Create `lib/gallery/storage.ts`, `tests/unit/gallery-storage-operation.postgres.integration.test.mjs`, `vitest.gallery-storage-postgres.config.ts`, one additive `prisma/migrations/<timestamp>_gallery_storage_operation_foundation/migration.sql`, and the corresponding `prisma/schema.prisma` model. Modify only the Gallery Prisma repository composition if a narrow storage-operation repository must share its client; do not alter D's semantic behavior, A–E migrations, rights, qualification, eligibility, UI, Commerce, or package dependencies.

### Schema and interfaces

Add `GalleryStorageOperation` with the minimum fields/constraints in section 13. Create a `GalleryStoragePort` contract with provider-neutral request/receipt/inspection/cleanup types and a deterministic in-memory reference adapter. Create a Prisma storage-operation repository with register, get, begin, record/write observation, verify, fail, and retry/replay methods. The database trigger must permit only declared CAS state edges and immutable terminal history.

### Behaviors and fail-closed rules

- Tenant-local same operation + same material request replays; changed material conflicts.
- Pending, uncertain, failed, orphaned, cleanup-pending, and verified are distinct states; only verified output may become input to a later D bridge.
- No storage receipt creates a GalleryAsset, GalleryDerivative, rights assessment, qualification, eligibility, approval, publication, or provider authority.
- Missing/foreign/mismatched operation, metadata, evidence, or CAS version fails closed without foreign data disclosure.
- Provider object references are opaque, non-canonical, and never supplied by a caller as a path/key authority.
- Local database transitions are transactional. External operations are recorded as uncertain until observable; no distributed atomicity claim.

### Tests and validation

Add focused unit tests plus disposable-PostgreSQL tests for authorization/tenant isolation, duplicate registration, replay/conflict, valid/invalid state edges, terminal immutability, concurrent callbacks, storage-write/database-failure recovery seam, response-loss replay, retry lineage, and no A–C authority manufacture. Run the new focused suite, existing A–E Gallery suites, editor assets/domain/persistence regressions, `npm.cmd run prisma:generate`, `npx.cmd prisma validate`, disposable identity verification, migration deploy/status, `npx.cmd tsc --noEmit --incremental false`, affected ESLint, and `git diff --check`.

### Protected-worktree rules and hard stop

Verify the linked worktree, branch, HEAD, dirty state, A–E reports, and migration hashes before editing. Preserve all unrelated changes. Do not install packages, select/configure a provider, touch credentials or `.env`, call external storage, upload/download bytes, decode images, scan malware, create transformations, alter Gallery UI, or deploy. Stop once the storage-operation foundation and its regression evidence pass; report the exact provider/configuration decision still needed for Slice 2.

## 18. SECOND POST-RESET SOL MEDIUM SHIFT

If Slice 1 passes, the likely second shift is **one server-side provider adapter plus verified-storage bridge to D**. It depends on Slice 1's stable storage operation ID, state machine, receipt model, fake contract, and migration. Complexity is medium-to-high because it crosses an external consistency boundary and requires a provider choice/configuration, but it remains normal Sol Medium work once those inputs are authorized.

It should implement a single adapter behind the Slice 1 contract, verify observed byte size/MIME/checksum from the stored object, record/reconcile response loss, and pass only exact verified metadata to D's existing registration/completion sequence. It must use a sandbox/non-production boundary and provider contract tests. Safe stop: verified storage receipt plus D ingestion completion works with one provider; no direct client uploads, scanners, image decoding, transformations, retrieval UI, eligibility, approval, or deployment.

Before starting it, verify Slice 1 migration/status/tests, no provider detail has leaked into canonical rows, the provider/account/environment and server-only credential ownership are explicitly authorized, provider-side idempotency semantics are documented, and a non-production storage target exists. Those external items are currently unavailable locally.

## 19. ASTRA ESCALATION SCREEN

**ASTRA ESCALATION — NOT REQUIRED AT THIS STAGE.** The repository contains no contradiction between provider-neutral Gallery truth and an operational receipt/adapter model. A local Sol Medium implementation can add the needed durable boundary without redesigning A–E. Escalate only if a selected provider cannot support tenant isolation plus stable idempotency/reconciliation, or if provider receipt semantics force canonical identity or invalidate the required failure model.

## 20. KNOWN UNKNOWNS

- No storage provider, account, bucket/container, server-only configuration convention, credential owner, or non-production target is authorized or present locally.
- Current Vercel runtime limits for binary work were not verified live. The repository has no Gallery runtime configuration. Treat whether processing belongs in a Next server route, worker, or external service as **EXTERNAL VERIFICATION REQUIRED** once provider and payload size are known.
- `sharp@0.35.3` is present only transitively through Next 16.3.0 and has no Gallery import. It is not a selected media-processing dependency and should not be relied on without an explicit dependency/runtime/security decision.
- Malware scanner, quarantine retention policy, public-serving policy, accepted media set, size/quota limits, EXIF/privacy policy, transformation recipes, and direct-upload policy are not locally decided.
- The adapter must not assume Vercel Blob, S3, R2, filesystem, CDN, or Printify. Provider selection is a genuine later owner decision before Slice 2.

## 21. EXACT NEXT COMMAND

```text
OWNER AUTHORIZATION — MERCH CENTER / CUSTOM EDITING
ASSET / GALLERY PIPELINE
FIRST POST-A–E IMPLEMENTATION SHIFT
DURABLE STORAGE-OPERATION / RECEIPT FOUNDATION

Run on GPT-5.6 SOL MEDIUM.

Repository: D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1
Required branch: codex/pre-v1f-canonical-convergence
Expected HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927

Before editing, verify repository, branch, HEAD, protected dirty status, A–E reports, historical Gallery migration hashes, and that the final A–E regression remains 86/86 PASS. Preserve all existing work. Do not reset, clean, stash, restore, checkout, switch branches, commit, merge, rebase, deploy, touch production, alter unrelated files, or rewrite historical migrations.

Objective: add the smallest provider-neutral, tenant-scoped durable storage-operation/receipt foundation needed to represent an external write before D ingestion registration can safely occur. The foundation must model pending/uncertain/verified/failed/orphan-cleanup operational truth, deterministic same-operation replay, material-change conflict, CAS transitions, immutable terminal history, retry lineage, and reconciliation seams. It must not claim distributed atomicity.

Use the closed A–E authority model exactly. Storage receipt, binary observation, and future transformation are operational evidence only. They must not create or alter Design, National Edition, Production Master, Master Version, GalleryDerivative, GalleryAsset, rights, qualification, eligibility, approval, publication, Commerce, provider authority, or UI behavior. Preserve D unchanged except for a narrowly necessary shared composition seam; do not bridge a receipt into D completion in this shift.

Authorized implementation scope:
1. Add one minimal GalleryStorageOperation Prisma model and one additive Gallery-only migration. It must have tenant-qualified identity and operation uniqueness, deterministic request fingerprint, state/version CAS, optional opaque object/receipt and expected/observed metadata, provenance/validation/failure fields, retry linkage, timestamps, RESTRICT foreign keys, indexes for state/retry/reconciliation, and a narrow trigger that makes terminal history immutable and permits only declared state-machine edges.
2. Add lib/gallery/storage.ts with provider-neutral storage-operation types, a GalleryStoragePort contract, a deterministic in-memory fake adapter, and a Prisma repository/service supporting register/get/begin/record observation/verify/fail/replay/retry. Keep all provider details opaque and server-bound; no provider SDK, credentials, bucket name, URL, filesystem path, or direct upload code.
3. Add focused unit and disposable-PostgreSQL integration tests plus a dedicated Vitest config. Prove tenant isolation, same-operation replay, changed-material conflict, invalid state rejection, terminal immutability, concurrent transition winner, retry preservation, response-loss replay, database-failure-after-external-write recovery seam, orphan/cleanup-pending representation, and that no storage operation creates Gallery assets/derivatives/rights/qualification/eligibility/approval/publication.
4. Create docs/readiness/asset-gallery-storage-operation-foundation.md recording exact behavior, migration safety, database identity, test counts, preservation, remaining provider decision, and hard stop.

Database safety: use only the disposable PostgreSQL database after verifying current_database() = fafo_foundation_commerce_v1d_test and current_user = fafo_v1d_test. Production remains untouched. Inspect the new migration for no DROP, destructive ALTER, ON DELETE CASCADE, global checksum uniqueness, provider coupling, tenant leakage, or unrelated-table change.

Required validation: focused new suite; A–E Gallery suites; editor assets/domain/persistence regressions; npm.cmd run prisma:generate; npx.cmd prisma validate; prisma migrate deploy/status against the disposable database; npx.cmd tsc --noEmit --incremental false; ESLint over affected files; git diff --check; final status/preservation inspection.

Hard stop: do not select or configure a provider, install dependencies, touch package.json/.env/credentials, call external storage, upload/download actual binaries, decode or transform media, scan malware, create thumbnails, build UI/retrieval, connect the receipt to D completion, alter eligibility/rights/qualification, or deploy. If the foundation passes, stop and report Slice 2 readiness. If provider neutrality, tenant isolation, or external-reconciliation requirements cannot be represented with this model, preserve evidence and report the exact blocker; do not redesign A–E speculatively.
```

POST-A–E STORAGE / INGESTION / TRANSFORMATION READINESS — PASS
FIRST POST-RESET SOL MEDIUM SHIFT — READY
SECOND POST-RESET SHIFT — MAPPED
A–E FOUNDATION — CLOSED AND UNCHANGED
OWNER INTERVENTION — NONE
