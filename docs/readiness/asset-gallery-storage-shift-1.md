# ASSET / GALLERY PIPELINE
# POST-A–E IMPLEMENTATION — SHIFT 1
# DURABLE PROVIDER-NEUTRAL STORAGE OPERATION / RECEIPT FOUNDATION

## 1. RESULT

**PASS.** A durable tenant-scoped provider-neutral storage-operation foundation now represents PENDING, UNCERTAIN, VERIFIED, FAILED, ORPHANED, and CLEANUP_PENDING external-storage truth. It does not implement a real provider or connect verified storage to Checkpoint D ingestion.

## 2. STARTING STATE

- Repository: D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1
- Branch: codex/pre-v1f-canonical-convergence
- HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927
- The protected dirty Storefront/Editor/A–E worktree matched the completed preflight.
- Fresh pre-edit integrated baseline: 8 files, 86/86 tests PASS.
- The repository-local Next 16.3.0 Vitest and TypeScript guides were read before code changes.

## 3. FILES CREATED

- lib/gallery/storage.ts
- prisma/migrations/20260907233000_gallery_storage_operation_foundation/migration.sql
- prisma/migrations/20260907234500_gallery_storage_operation_state_shape_hardening/migration.sql
- tests/unit/gallery-storage.postgres.integration.test.mjs
- vitest.gallery-storage-postgres.config.ts
- docs/readiness/asset-gallery-storage-shift-1.md

The second migration is a narrow remediation created after the adversarial suite demonstrated that the first trigger accepted unrelated cleanup evidence on an otherwise legal transition.

## 4. FILES MODIFIED

- prisma/schema.prisma — added only the separate GalleryStorageOperation model.

No A–E source, test, report, or historical migration was modified.

## 5. SCHEMA / MIGRATION

GalleryStorageOperation owns operational storage truth only. It stores tenant-qualified storage-operation and replay identity, deterministic request fingerprint, retry lineage, adapter routing key, explicit state/CAS version, optional expected metadata, opaque storage reference/receipt, observed verified metadata, provenance/evidence, failure/uncertainty/orphan/cleanup evidence, and lifecycle timestamps.

The model is deliberately unrelated to GalleryAsset, GalleryDerivative, and GalleryIngestionAttempt. Its only relation is the tenant-qualified retry self-relation with onDelete: Restrict.

Constraints and indexes:

- primary key (tenantId, id)
- tenant-local unique (tenantId, operationId)
- indexes for tenant/state/time, retry lineage, and opaque storage-reference reconciliation
- no checksum uniqueness
- no provider-specific schema
- no cascade deletion

The foundation migration creates the model, indexes, self-FK, and history trigger. The remediation migration uses CREATE OR REPLACE FUNCTION to enforce complete per-transition evidence shape and immutable established evidence. Both were applied only to the verified disposable database.

## 6. STORAGE OPERATION AUTHORITY

PrismaGalleryStorageRepository provides register, get, markUncertain, verify, fail, markOrphaned, and requestCleanup.

Expected domain outcomes are typed and frozen: success/replay, invalid request, integrity mismatch, idempotency conflict, forbidden, tenant-safe not found, stale version, invalid transition, and persistence failure.

GalleryStoragePort is the provider-neutral inspection seam. DeterministicGalleryStoragePort is a test/reference adapter keyed by tenant, adapter key, and operation ID. It performs no external I/O and manufactures no provider or Gallery authority.

## 7. STATE MACHINE

Allowed transitions are:

- PENDING -> VERIFIED
- PENDING -> UNCERTAIN
- PENDING -> FAILED
- UNCERTAIN -> VERIFIED
- UNCERTAIN -> FAILED
- UNCERTAIN -> ORPHANED
- ORPHANED -> CLEANUP_PENDING

VERIFIED, FAILED, and CLEANUP_PENDING are terminal in Shift 1. ORPHANED can only request cleanup. Cleanup execution/resolution is intentionally absent.

Each state has a complete evidence shape. UNCERTAIN cannot carry a storage reference or cleanup evidence. VERIFIED requires opaque reference/receipt, observed checksum/MIME/size, verification evidence, and timestamp. FAILED requires failure code/evidence/time and cannot carry verified/orphan output. ORPHANED requires retained uncertainty plus opaque object/receipt and orphan evidence, but no verified metadata. CLEANUP_PENDING retains orphan truth and adds cleanup request evidence.

## 8. IDEMPOTENCY / CAS

Registration fingerprints tenant, retry identity, adapter key, optional expected metadata, declared filename, provenance, and creation time. The caller-supplied candidate row ID is not material replay identity.

Same tenant + same operation + same material request returns the original durable operation with replayed: true, including after another repository/client instance races creation. A changed material request returns IDEMPOTENCY_CONFLICT.

A retry requires an exact failed predecessor in the same tenant. It may use new operation/row identity and creation time, but cannot change adapter, expected metadata, filename, or provenance.

All transitions use tenant/id/state/version predicates with updateMany. One concurrent writer wins; a stale writer receives STALE_VERSION with current version/state. Verification now checks current state/version before comparing receipt metadata, so stale work is never evaluated as current.

## 9. STORAGE RECEIPT TRUTH

A verified receipt contains an opaque external storage reference, opaque receipt/version reference, observed checksum with algorithm, observed MIME type, observed positive byte size, verification time, and provenance/evidence.

Optional expected checksum/MIME/size are compared exactly. A mismatch returns INTEGRITY_MISMATCH and does not change durable state. A reference without the verified receipt/evidence/metadata shape cannot become VERIFIED through the repository or direct database transition.

Verified storage creates no asset, derivative, ingestion attempt, rights, qualification, eligibility, approval, or publication truth.

## 10. UNCERTAIN / ORPHAN / CLEANUP MODEL

UNCERTAIN records response loss or another unresolved external outcome without claiming object existence or failure. It remains resolvable by later inspection.

ORPHANED records evidence that an opaque object/receipt exists but cannot safely enter the intended flow. It has no verified observed metadata and cannot enter D ingestion.

CLEANUP_PENDING records a cleanup request while preserving the object, uncertainty, and orphan history. It is not successful business completion, and Shift 1 performs no deletion or cleanup worker activity.

## 11. TENANT ISOLATION

Every repository lookup and mutation is tenant-qualified and requires custom-shop.operate. Different tenants may use the same row or operation IDs without collision. A foreign tenant cannot read or transition another tenant’s operation and receives NOT_FOUND, avoiding existence disclosure.

The deterministic adapter key also includes tenant scope, so an observation registered for tenant A is not visible to tenant B. Opaque external references never bypass repository authorization.

## 12. DATABASE HARDENING

The database trigger enforces immutable request identity/fingerprint, immutable established receipt/evidence/timestamps, exact one-step CAS advancement, only the seven declared state edges, complete state-consistent evidence, immutable VERIFIED/FAILED/CLEANUP_PENDING states, and delete rejection.

Direct database probes prove rejection of an incomplete VERIFIED transition, operation-ID rewrite, reference-only mutation, deletion, terminal rewriting, and unrelated evidence smuggled through a legal transition.

## 13. TESTS

Focused command:

    npx.cmd vitest run --config vitest.gallery-storage-postgres.config.ts

Final result: 1 file, 10/10 tests PASS.

The grouped scenarios cover all twenty required behaviors: PENDING creation, exact replay, changed-request conflict, stale CAS, both verified paths, uncertainty, durable failure, orphan/cleanup separation, repository and direct-database invalid transitions, identity/history immutability, tenant isolation, concurrent creation/replay, concurrent CAS, reference non-authority, deterministic fake behavior, retry material preservation, and zero A–E authority side effects.

## 14. REGRESSION

Final combined command:

    npx.cmd vitest run tests/unit/gallery-storage.postgres.integration.test.mjs tests/unit/gallery-checkpoint-e.adversarial.postgres.integration.test.mjs tests/unit/gallery-checkpoint-d.postgres.integration.test.mjs tests/unit/gallery-checkpoint-c.postgres.integration.test.mjs tests/unit/gallery-checkpoint-b.postgres.integration.test.mjs tests/unit/gallery-checkpoint-a.test.mjs tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs tests/unit/editor-persistence.postgres.integration.test.mjs

Result: 9 files, 96/96 tests PASS.

The combined suite initially reported 95/96 because the new side-effect test used global table counts while A–E fixtures ran concurrently. The assertion was corrected to count only the storage suite’s two tenant IDs. This was a test-isolation defect; no application behavior failed.

Static validation:

- Prisma Client 6.19.3 generation — PASS
- npx.cmd prisma validate — PASS
- npx.cmd prisma migrate status — PASS, 13 migrations up to date
- npx.cmd tsc --noEmit --incremental false — PASS
- affected-file ESLint — PASS
- git diff --check — PASS; only pre-existing line-ending notices

## 15. PROTECTED WORKTREE AUDIT

A pre-edit aggregate covered 68 protected files under Gallery, domain, editor, readiness, migrations, and unit tests:

2A0844F078DCB58CECBDB21AE1CA0F592E3CDB6E5A8D08617DB081C5A4CC027B

The final aggregate after excluding only Shift 1’s authorized new files remains exactly the same.

All A–E migration hashes remain unchanged. No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, deletion, unrelated edit, dependency change, or deployment occurred.

## 16. PRODUCTION DATABASE STATUS

Production was untouched.

Before database mutation, identity was verified:

- current_database() = fafo_foundation_commerce_v1d_test
- current_user = fafo_v1d_test

Only that disposable database received the two additive Shift 1 migrations. Final status reports 13 migrations and an up-to-date schema.

## 17. DEFECTS FOUND AND REMEDIATED

1. **Database state-shape gap.** A direct PENDING -> UNCERTAIN update could include premature cleanup evidence because the first trigger validated the edge but not every unrelated field. The adversarial test failed with “Missing expected rejection.” The additive hardening migration now enforces complete state shapes and immutable established evidence; targeted retest passes.
2. **Stale-versus-integrity ordering.** verify compared expected receipt metadata before classifying stale state/version. A stale caller with changed metadata received INTEGRITY_MISMATCH instead of STALE_VERSION. Current state/version now takes precedence; targeted retest passes.
3. **Combined-test isolation.** The side-effect assertion used global counts and raced A–E fixture creation. Counts are now scoped to the storage suite tenants; focused and combined tests pass.

The first ordinary baseline test attempt hit the known Vite .vite-temp EPERM before executing tests. The established authorized linked-worktree path passed 86/86. An initial database-identity one-liner was malformed by PowerShell dollar expansion and failed at JavaScript parse time; the literal-quoted probe then confirmed the disposable database before migration.

## 18. SCOPE NOT ENTERED

No real provider, SDK, credentials, environment file, bucket/account, external storage API, binary upload/download, D ingestion bridge, binary inspection, image parsing, EXIF processing, malware scan, transformation recipe/attempt, thumbnail, derivative generation, retrieval UI, Master Artwork Viewer, renderer, preflight, proof, checkout, Commerce change, or deployment was implemented.

## 19. UNRESOLVED ITEMS

- Storage provider and non-production account/target selection
- server-only provider configuration and credential ownership
- provider idempotency and receipt semantics
- actual byte-level checksum/MIME/signature inspection
- quarantine, malware scanning, retention, quota, and privacy policies
- reconciliation and cleanup workers
- verified-storage bridge into D ingestion

These are later dependencies, not Shift 1 defects.

## 20. NEXT DEPENDENCY

The next dependency is Shift 2: one separately authorized real provider adapter plus exact verified-storage bridge into the existing D ingestion registration/completion boundary. It must first resolve provider/configuration authority and use a non-production storage target. It may not add transformations, public retrieval, rights, qualification, eligibility, approval, publication, Commerce, or deployment.

POST-A–E STORAGE SHIFT 1 — PASS
DURABLE STORAGE OPERATION / RECEIPT FOUNDATION — COMPLETE
A–E FOUNDATION — PASS AND PRESERVED
REAL PROVIDER ADAPTER — NOT STARTED
D INGESTION BRIDGE — NOT STARTED
SECOND POST-RESET SOL MEDIUM SHIFT — READY
OWNER INTERVENTION — NONE
