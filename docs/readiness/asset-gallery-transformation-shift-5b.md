# Asset / Gallery Pipeline — Transformation Shift 5B

## 1. RESULT

**PASS.** A successful Shift 5A execution can now register its exact transformed bytes with the existing provider-neutral storage lifecycle, write them through a production-capable Cloudflare R2 S3 adapter, verify the durable object with HEAD and bounded GET read-back, and persist immutable `VERIFIED` receipt truth. Ambiguous writes remain `UNCERTAIN`; mismatched objects become `ORPHANED`; cleanup is explicit and replayable. Output Binary Validation 5C and every downstream authority remain unstarted.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Fresh SHA-256 manifest: 95 dirty/protected files.
- Exact pre-edit integrated baseline: 13 files, 142/142 tests passed.
- Starting disposable database: `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test`, 19 migrations, up to date.
- No unexpected pre-edit drift was found.

## 3. FILES CREATED/MODIFIED

Modified:

- `package.json` and `package-lock.json`: exact direct `@aws-sdk/client-s3` dependency.
- `prisma/schema.prisma`: tenant-qualified execution-to-storage relation.
- `lib/gallery/storage.ts`: optional immutable transformation-execution identity in storage registration, fingerprints, retry comparison, persistence, and returned truth.

Created:

- `lib/gallery/durable-storage.ts`.
- `lib/gallery/cloudflare-r2-storage-adapter.ts`.
- `prisma/migrations/20260908005000_gallery_transformation_output_storage/migration.sql`.
- `tests/unit/gallery-transformation-output-storage.postgres.integration.test.mjs`.
- `vitest.gallery-transformation-output-storage-postgres.config.ts`.
- This readiness report.

No older migration or unrelated Storefront, Editor, Gallery, Commerce, UI, credential, or deployment file was rewritten.

## 4. R2 ADAPTER IMPLEMENTATION

`CloudflareR2GalleryStorageAdapter` uses the S3-compatible `PutObject`, `HeadObject`, `GetObject`, and `DeleteObject` commands from exact direct dependency `@aws-sdk/client-s3@3.1127.0`. The client uses region `auto` and the account-scoped R2 endpoint. `PutObject` uses `If-None-Match: *`, exact content length/type, and NRDC-computed SHA-256/byte-count metadata. A precondition collision is reconciled by HEAD and succeeds only if exact metadata matches. The adapter normalizes missing, known rejection, provider unavailability, malformed responses, and ambiguous outcomes into provider-neutral states and codes.

## 5. PROVIDER-NEUTRAL BOUNDARY

`GalleryDurableStorageAdapter` exposes normalized `put`, `head`, `get`, and `delete` operations using tenant ID, opaque adapter key, opaque logical storage reference, bytes, SHA-256, MIME type, byte count, and `AbortSignal`. AWS SDK imports, the R2 adapter key, S3 commands, endpoint construction, bucket names, and R2 credentials exist only in `cloudflare-r2-storage-adapter.ts`. No R2 type or identifier enters provider-neutral orchestration, asset identity, transformations, validation, derivatives, Editor state, catalog, qualification, rights, or Commerce.

## 6. CONFIGURATION/CREDENTIAL CONTRACT

The server-side configuration shape is `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Account, bucket, and bounded non-empty credential fields are validated before client construction. Missing or malformed configuration throws only `R2_CONFIGURATION_INVALID`; values are not included in errors, evidence, rows, tests, logs, or this report. No real credential was read or used.

## 7. OBJECT IDENTITY / KEY STRATEGY

The provider-neutral logical reference is `gallery-object-v1:<SHA-256>`, derived from the tenant, immutable execution-attempt ID, and authoritative output checksum. It is not an asset ID or derivative ID. The adapter alone maps it to `nrdc/gallery/v1/<tenant SHA-256>/<object SHA-256>`. Raw tenant text, filenames, user paths, slashes, and traversal text never enter the key. This yields tenant isolation, no cross-execution collision, stable replay identity, and the same object identity for an explicit retry of the same immutable execution output.

The normalized receipt is a digest of tenant, logical reference, authoritative checksum, MIME type, and byte count. Bucket/key and provider-specific response types are not persisted. ETag is ignored as content identity.

## 8. TRANSFORMATION→STORAGE BRIDGE

`GalleryTransformationOutputStorageService` loads the tenant-authorized execution from PostgreSQL and requires immutable state `ENGINE_SUCCEEDED`. It independently hashes and measures the supplied in-memory bytes and rejects any mismatch before registration or provider use. The storage operation binds the execution ID and exact output checksum/count/MIME in its existing request fingerprint and expected metadata. The execution relation preserves the exact transformation, canonical recipe, engine/version, input evidence, and output evidence needed later without changing the 5A meaning of execution success.

## 9. DURABLE WRITE TRUTH

The service first creates a `PENDING` storage operation. Only then may it issue one bounded conditional provider write. A successful PUT is insufficient: HEAD metadata and a bounded GET must both match the execution checksum, byte count, MIME type, receipt, and actual read bytes before the repository CAS transition records `VERIFIED`. Execution success and storage success remain distinct rows and truths.

## 10. READ-BACK / VERIFICATION

HEAD requires valid NRDC SHA-256 metadata, decimal byte count, MIME type, and consistent content length. GET is bounded by the expected byte count. The service independently rehashes and recounts the returned bytes and requires GET and HEAD receipts to agree. The verified repository transition persists the opaque logical reference, normalized receipt, observed checksum/type/count, evidence, timestamp, and version. A replay of `VERIFIED` performs read-back again before returning bytes.

## 11. FAILURE / UNCERTAINTY / RECOVERY

Each provider call has a 15-second default orchestration deadline, a 30-second hard constructor ceiling, and an abort signal. Unknown/network/5xx/408/429 outcomes and non-cooperative timeouts normalize to uncertainty. A possibly successful PUT is recorded `UNCERTAIN` and immediately reconciled once with HEAD; exact HEAD plus GET can advance it to `VERIFIED`. Missing or still ambiguous state remains `UNCERTAIN` and is never rewritten automatically. A crash-shaped `PENDING` row plus existing exact object is recovered by HEAD/GET without another PUT. Known rejection becomes `FAILED`. Unexpected or read-back-mismatched objects become `ORPHANED` with opaque object identity and evidence.

If database persistence fails after provider success, the already-created `PENDING` operation and deterministic reference permit the same recovery path on replay. Concurrent CAS loss reloads the winner and accepts it only when it is already exact `VERIFIED` truth.

## 12. REPLAY / IDEMPOTENCY

Existing tenant-local operation IDs and request fingerprints converge exact replays and reject changed material. Conditional object creation prevents silent overwrite. A `PENDING` replay heads the deterministic object before considering PUT. An `UNCERTAIN` replay only reconciles; it does not issue an uncontrolled replacement write. A `VERIFIED` replay revalidates durable bytes. A new storage attempt after known `FAILED` state requires a new operation identity and explicit same-tenant, same-execution retry lineage. Concurrent exact calls converge on one storage row and logical object reference.

## 13. ORPHAN / CLEANUP BEHAVIOR

A conflicting existing object or HEAD/GET/read-byte mismatch advances through `UNCERTAIN` to `ORPHANED`; it never becomes verified. Cleanup requires explicit `ORPHANED` → `CLEANUP_PENDING` persistence before DELETE. Delete failure leaves durable cleanup-pending truth for retry. DELETE is idempotent, followed by HEAD, and reports success only when absence is verified. The row deliberately remains `CLEANUP_PENDING`, preserving the existing terminal lifecycle and making response-loss recovery re-run idempotent delete plus absence verification rather than trusting ephemeral completion.

## 14. COST / RETRY SAFETY

There is no background copy, bulk migration, replication, live probe, or automatic unbounded retry. One service call performs at most one PUT, one reconciliation HEAD, one verification GET, and the necessary database CAS operations. Uncertain replay does not re-PUT a missing object. Conditional create and deterministic identity bound concurrent/duplicate cost and prevent overwrite. Cleanup is explicit and one DELETE per call.

## 15. DATABASE HARDENING

Additive migration `20260908005000_gallery_transformation_output_storage` adds the optional tenant-qualified execution foreign key, relation index, and a partial unique index allowing only one primary output-storage attempt per execution while permitting explicit retries after failure. A BEFORE INSERT trigger requires linked execution state `ENGINE_SUCCEEDED`, complete result evidence, exact checksum/count/PNG MIME match, `PENDING` version zero, and the canonical output filename. Direct SQL retry rows must reference a same-tenant `FAILED` storage row for the same execution, adapter, and expected metadata. Existing storage history guards continue to protect request identity, evidence, CAS transitions, terminal states, and deletion.

## 16. ADVERSARIAL DEFECTS FOUND/FIXED

The initial 12/12 focused pass exposed four hardening needs during adversarial review:

1. Adapter methods accepted a signal, but orchestration did not impose its own deadline. A bounded provider-call race now aborts and records `PROVIDER_TIMEOUT` even for non-cooperative adapters.
2. The service verified bytes, but the R2 adapter did not independently bind its PUT body to the claimed SHA-256. The adapter now hashes the body before issuing PUT.
3. Two exact concurrent callers could race the final storage CAS. The loser now reloads and read-verifies the exact `VERIFIED` winner instead of reporting a false persistence failure.
4. The neutral orchestration initially named and hardcoded the R2 adapter key. The key now lives only in the R2 adapter; the provider-neutral request carries and matches an opaque adapter key.

Focused and integrated suites passed after these repairs.

## 17. FOCUSED TESTS

`npx.cmd vitest run --config vitest.gallery-transformation-output-storage-postgres.config.ts` — **15/15 PASS**.

Coverage includes exact success/read-back/replay, no 5C authority, replacement-byte rejection, response loss, crash-shaped recovery, mismatched read orphaning, delete failure and cleanup replay, missing-object uncertainty, uncertain replay without rewrite, non-cooperative timeout, concurrent convergence, explicit failure retry, unexpected object conflict, tenant crossover, changed idempotent material, credential redaction, conditional deterministic R2 keys, ETag exclusion, direct SQL evidence spoof rejection, exact dependency ownership, and SDK-boundary confinement.

## 18. INTEGRATED REGRESSION

Exact integrated regression through Shift 5B, Shift 5A, Shift 4, Binary Validation 3, Storage 2, Storage 1, Checkpoints A–E, editor-assets, editor-domain, and editor-persistence: **14 files, 157/157 PASS**.

Additional validation:

- TypeScript `--noEmit --incremental false`: PASS.
- Affected-file ESLint: PASS.
- Prisma validate and generate: PASS.
- Prisma migrate status: 20 migrations, disposable schema up to date.
- `npm.cmd ls @aws-sdk/client-s3 --depth=0`: direct exact `3.1127.0` PASS.
- `npm.cmd ci --dry-run --ignore-scripts`: package/lockfile integrity PASS.
- `git diff --check`: PASS; pre-existing line-ending notices only.

## 19. PROTECTED-WORKTREE AUDIT

- Final branch: `codex/pre-v1f-canonical-convergence`.
- Final HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- Protected pre-edit manifest: 95 files.
- Authorized pre-existing files changed by 5B: `package.json`, `package-lock.json`, `prisma/schema.prisma`, and `lib/gallery/storage.ts`.
- Authorized new files: provider-neutral implementation, R2 adapter, additive migration, focused test/config, and this report.
- Unexpected protected-file mismatches: zero.
- No reset, clean, checkout-over, discard, stash, commit, merge, rebase, or untracked-file deletion occurred.

## 20. PRODUCTION DB STATUS

**UNTOUCHED.** Only verified disposable database `fafo_foundation_commerce_v1d_test` as `fafo_v1d_test` received migration `20260908005000`. Final status reports 20 migrations and an up-to-date disposable schema.

## 21. SCOPE NOT ENTERED

No live R2 account, bucket, object, network request, paid activity, or production credential was used. No output ingestion attempt, output Binary Validation, Gallery asset/derivative, rights, consent, compatibility, production qualification, editor eligibility, publication, storefront availability, Printify submission, Commerce work, UI work, deployment, or production data change occurred.

## 22. 5C READINESS

5B now provides tenant-qualified immutable execution lineage, a durable verified storage operation, opaque storage reference, authoritative SHA-256/count/MIME evidence, and bounded provider-neutral read-back. A separately authorized 5C can bridge that verified output storage into a new ingestion attempt and reuse Binary Validation 3. It must still establish output validation as its own truth and must not infer derivative, qualification, eligibility, publication, or Commerce authority from 5A or 5B.

## 23. OWNER DECISIONS REMAINING

Owner authorization remains required for live R2 configuration/credentials/resources, production migration/deployment, Shift 5C output binary validation, derivative registration, and every qualification/publication/downstream authority. No such decision was inferred here.

TRANSFORMATION SHIFT 5B — PASS
CLOUDFLARE R2 ADAPTER — COMPLETE
PROVIDER-NEUTRAL STORAGE BOUNDARY — PRESERVED
DURABLE OUTPUT WRITE — COMPLETE
DURABLE OUTPUT READ-BACK — COMPLETE
STORAGE VERIFICATION / RECEIPT TRUTH — COMPLETE
UNCERTAINTY / RECOVERY — COMPLETE
TRANSFORMATION SHIFT 5A — PASS AND PRESERVED
SHIFT 4 — PASS AND PRESERVED
BINARY VALIDATION SHIFT 3 — PASS AND PRESERVED
STORAGE SHIFTS 1–2 — PASS AND PRESERVED
A–E FOUNDATION — PASS AND PRESERVED
OUTPUT BINARY VALIDATION — NOT STARTED
DERIVATIVE REGISTRATION — NOT STARTED
PRODUCTION DATABASE — UNTOUCHED
PRODUCTION R2 CREDENTIALS — NOT USED
PRODUCTION DEPLOYMENT — NOT PERFORMED
