# ASSET / GALLERY PIPELINE
# POST-A–E IMPLEMENTATION — SHIFT 3
# BINARY INTEGRITY + STRUCTURAL VALIDATION FOUNDATION

## 1. RESULT

**PASS.** Shift 3 adds a provider-neutral bounded binary-acquisition contract, deterministic reference acquisition, streaming SHA-256 and byte-count integrity checks, narrow PNG container validation, and durable append-only validation evidence. It stops before transformation, pixel decoding, production qualification, and derivative creation.

## 2. VERIFIED STARTING STATE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`
- Branch: `codex/pre-v1f-canonical-convergence`
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`
- The dirty inventory matched the completed Shift 2 state; no unexpected mutation was present.
- Starting inventory: 75 files, aggregate `36A4AFA88CAA9BE75F41487E34F470DE69C53D46CA87F4034CABA7B88CCF4A8E`.
- Fresh pre-edit integrated baseline: 10 files, 107/107 tests PASS.
- Shift 2 evidence and the actual storage, bridge, ingestion, schema, and migration contracts were read before implementation.

## 3. FILES CREATED

- `lib/gallery/binary-validation.ts`
- `prisma/migrations/20260908001000_gallery_binary_validation/migration.sql`
- `prisma/migrations/20260908002000_gallery_binary_validation_evidence_hardening/migration.sql`
- `tests/unit/gallery-binary-validation.postgres.integration.test.mjs`
- `vitest.gallery-binary-validation-postgres.config.ts`
- `docs/readiness/asset-gallery-binary-validation-shift-3.md`

The second migration is additive hardening created after adversarial review found that the initial database trigger required result evidence but did not fully validate its shape and validator-version binding.

## 4. FILES MODIFIED

- `prisma/schema.prisma` — added GalleryBinaryValidation and the tenant-qualified relation from GalleryIngestionAttempt.

No A–E, Storage Shift 1, Storage Shift 2, Commerce, Storefront, or unrelated Editor implementation was modified. None of the previous 14 migrations was rewritten.

## 5. ACQUISITION BOUNDARY

`GalleryBinaryAcquisitionPort.acquire` receives tenant, adapter key, opaque verified storage reference, resource limits, and an AbortSignal. It returns FOUND with an async byte stream and acquisition evidence, or an explicit MISSING, INACCESSIBLE, UNCERTAIN, or FAILED outcome. No filename, filesystem path, provider identity, or caller MIME claim establishes binary authority.

`DeterministicGalleryBinaryAcquisitionPort` keys scripted results by tenant, adapter key, and opaque storage reference. It produces reusable deterministic async streams without network, SDK, provider, credential, or production-artwork dependencies.

## 6. RESOURCE-SAFETY BOUNDARY

Validation consumes `AsyncIterable<Uint8Array>` incrementally. It hashes and counts chunks without assembling the object in memory. The PNG parser retains only bounded signature/header/chunk-state data, while a separately bounded probe retains at most `maxProbeBytes`.

Requests persist maximum byte count, probe bytes, and timeout. Defaults are engineering safeguards, not business policy:

- maximum byte count: 25 MiB
- maximum retained probe: 64 bytes
- timeout: 10 seconds

All are request-configurable within hard technical bounds. Abort applies to acquisition and each stream read. Resource excess becomes INDETERMINATE; timeout and retrieval interruption become operational FAILED. Iterator closure is best-effort and non-blocking.

## 7. BINARY INTEGRITY

Every completely acquired object receives an observed `sha256:<hex>` digest and exact bigint byte count. Both are compared with the authoritative VERIFIED GalleryStorageOperation metadata carried through the immutable Shift 2 D linkage. A provider-reported byte count, when present, must also match.

Zero bytes, authoritative byte-count mismatch, reported byte-count mismatch, and checksum mismatch produce durable INVALID evidence with distinct reasons. A matching digest proves exact byte identity only; it grants no other authority.

## 8. FORMAT DETECTION

Detection uses observed magic bytes only. Filename, caller MIME, and provider MIME do not override observed bytes.

- PNG is the only supported structural format because `image/png` is the concrete format already exercised by the authoritative Gallery chain.
- JPEG, GIF, and WebP signatures are recognized and returned as UNSUPPORTED without attempting universal parsing.
- Random/unrecognized bytes are UNKNOWN.
- Exact PNG signature followed by malformed structure is INVALID/MALFORMED.
- Exact PNG signature with incomplete structure is INVALID/TRUNCATED.

Unknown bytes are never silently relabeled.

## 9. STRUCTURAL VALIDATION

The incremental PNG validator checks the eight-byte signature, IHDR position and length, dimensions, allowed bit-depth/color-type combinations, compression/filter/interlace method values, chunk framing, critical chunk recognition, palette ordering required by indexed PNG, IDAT presence, IEND completion, trailing bytes, and CRC-32 for every chunk.

For a valid container it records dimensions, bit depth, color model, alpha capability/channel facts, transparency metadata presence, orientation metadata presence, and `CONTAINER_COMPLETE`. It does not decompress IDAT data, decode pixels, judge visual correctness, or claim production compatibility.

## 10. ALPHA / TRANSPARENCY SEMANTICS

Evidence distinguishes:

- PNG format supports alpha;
- the IHDR color type contains an alpha channel;
- a `tRNS` transparency metadata chunk is present;
- actual pixel transparency usage remains `UNKNOWN`.

No result claims a fully transparent background, transparent exterior, production-safe transparency, or satisfaction of FAFO's artwork requirement. Those require later pixel-level qualification/preflight work.

## 11. DURABLE VALIDATION EVIDENCE

GalleryBinaryValidation is tenant scoped and linked to one exact GalleryIngestionAttempt. That ingestion attempt is already immutably linked to its authoritative VERIFIED storage operation. Each record persists operation identity, request fingerprint, validator version, resource limits, provenance, explicit state/version, observed digest/count, detected format, structural facts, result/failure evidence, and timestamps.

Records begin PENDING and advance once to VALID, INVALID, UNSUPPORTED, UNKNOWN, INDETERMINATE, or operational FAILED. Terminal rows are immutable and undeletable. A later validator version or materially different request creates distinguishable historical evidence rather than overwriting an old result.

## 12. IDEMPOTENCY / REPLAY

The fingerprint binds tenant, exact ingestion attempt, validator version, effective limits, provenance, and request time. Tenant-local operation identity and fingerprint are both unique.

Exact retry after response loss or process restart returns the existing PENDING or terminal attempt. A candidate validation ID or operation ID does not create a duplicate for the same fingerprint. Reusing an operation ID with changed material returns IDEMPOTENCY_CONFLICT. Terminal replay bypasses acquisition, so completed evidence is not recomputed or replaced.

## 13. CONCURRENCY

Concurrent identical registration converges through the unique request fingerprint. Both workers may safely observe the same PENDING attempt. One terminal CAS wins. The other returns replay only when state, digest, byte count, format, structural facts, acquisition provenance, validator version, reason, and failure classification agree. Divergent observations return STALE_STATE and cannot overwrite or masquerade as replay.

## 14. TENANT ISOLATION

Registration, authoritative-input lookup, evidence retrieval, CAS finalization, and relations are tenant-qualified and require `custom-shop.operate`. A foreign ingestion attempt and a missing local attempt both return NOT_FOUND. A foreign validation ID is not discoverable. Identical local validation and operation IDs remain independent across tenants.

The deterministic acquisition key includes tenant scope, so an outcome registered for tenant B is not visible to tenant A.

## 15. DATABASE HARDENING

The two additive migrations create the validation table, tenant-qualified delete-restricting ingestion foreign key, tenant-local operation uniqueness, tenant-local material-fingerprint uniqueness, and history indexes.

Database triggers enforce:

- PENDING/version-zero insertion only;
- verified storage-linked D authority before insertion;
- positive and bounded resource settings;
- immutable request/input identity;
- exactly one PENDING-to-terminal version transition;
- complete state-specific evidence shapes;
- validator version equality inside result evidence;
- valid checksum/count shape;
- PNG structural facts for VALID;
- distinct UNKNOWN, UNSUPPORTED, INDETERMINATE, and FAILED shapes;
- immutable terminal evidence and delete rejection.

Direct database probes reject malformed terminal evidence, input relinking, terminal rewriting, deletion, and validation against missing/unverified linkage.

## 16. SECURITY BOUNDARY

Bytes and acquisition metadata are treated as untrusted. The implementation performs no content execution, external-reference following, decompression, pixel decoding, shell invocation, filename-based path access, path traversal, local-path identity, or byte rewriting. It uses only Node's built-in streaming SHA-256 and in-process bounded PNG container parsing; no dependency was added.

Structural validity is not malware evidence. No malware scanner or malware-safety claim exists.

## 17. TESTS

Focused command:

    npx.cmd vitest run --config vitest.gallery-binary-validation-postgres.config.ts

Final result: 1 file, 12/12 tests PASS.

Generated in-memory fixtures cover valid chunked PNG, filename/MIME spoofing, recognizable unsupported JPEG, random unknown bytes, truncated PNG, CRC corruption, zero bytes, authoritative and reported size mismatch, checksum mismatch, resource ceiling, missing/inaccessible/uncertain/failed retrieval, timeout, response-loss/restart replay, changed-request conflict, concurrent identical and divergent observations, tenant isolation, database hardening, authority separation, and two distinct logical identities with the same checksum.

## 18. INTEGRATED REGRESSION

The complete relevant regression includes Shift 3, Shift 2, Shift 1, Checkpoint E adversarial, D, C, B, A, editor-assets, editor-domain, and editor-persistence.

Result: 11 files, 119/119 tests PASS.

Additional validation:

- Prisma Client 6.19.3 generation — PASS
- Prisma schema validation — PASS
- migration deploy/status — PASS, 16 migrations up to date
- TypeScript with incremental output disabled — PASS
- affected-file ESLint — PASS
- `git diff --check` — PASS, with only pre-existing line-ending notices
- provider/network/transformation/shell scope scan — PASS, no matches

## 19. DEFECTS FOUND AND REMEDIATED

1. **Nullable public evidence shape.** Prisma nulls leaked through optional typed fields as `null`. The row mapper now converts absent format, structural facts, and result evidence to `undefined`; the failed focused assertion now passes.
2. **Acquisition-stage cancellation gap.** The initial timeout guarded stream reads but depended on the adapter honoring AbortSignal while returning the stream. Acquisition itself now races the same signal.
3. **Divergent concurrent replay.** Initial loser handling returned any terminal winner as replay. It now requires material terminal-evidence equivalence; a different observation returns STALE_STATE.
4. **Database evidence-shape gap.** The initial trigger required result evidence but did not validate its internal provenance/version/reason shape. The second additive migration binds that shape and strengthens every terminal state's allowed fields.
5. **Iterator close blocking.** Awaiting an untrusted iterator's optional `return` could defeat the timeout after failure. Close is now best-effort and non-blocking.

Focused retesting and the full integrated regression passed after remediation.

## 20. PROTECTED-WORKTREE AUDIT

After excluding only the intended `prisma/schema.prisma` modification, 74 pre-existing protected files had this pre-edit aggregate:

`60C8212DE8796268F4CF172A17E4BC172E4BB1AE842E92475276F532BC5015DD`

The final protected aggregate is identical. Mismatches: zero. All previous 14 migrations remain byte-identical. The only intended modified and new files are listed above.

Final branch: `codex/pre-v1f-canonical-convergence`

Final HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`

No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, deletion, normalization, dependency change, or deployment occurred.

## 21. PRODUCTION DATABASE STATUS

Production was untouched. Before migration, database identity was verified:

- database: `fafo_foundation_commerce_v1d_test`
- user: `fafo_v1d_test`

Only that disposable PostgreSQL database received the two additive Shift 3 migrations. Final status reports 16 migrations and an up-to-date schema.

## 22. SCOPE NOT ENTERED

No real provider selection, SDK, credentials, network retrieval, production artwork dependency, decompression, pixel decoding, MIME relabeling, EXIF processing, malware scanning, transformation recipe/operation, resize, crop, rotate, orientation normalization, recolor, alpha cleanup, background removal, thumbnail, print normalization, derivative creation/registration, renderer, preview, simulation, preflight, proof, Gallery UI, Master Artwork Viewer, Commerce change, production database change, or deployment was implemented.

## 23. UNRESOLVED ITEMS

- Real storage provider and non-production retrieval configuration remain an owner decision.
- Final product/business file-size and timeout policies remain unapproved; current values are engineering defaults.
- Pixel decoding, compressed image-data validation, actual transparency usage, color-profile interpretation, malware scanning, privacy/retention, and production qualification remain future work.
- JPEG, GIF, WebP, and any other formats remain unsupported for structural validation.

These are later dependencies and do not invalidate this foundation.

## 24. NEXT DEPENDENCY

The next dependency is a separately authorized transformation lifecycle that consumes exact durable VALID evidence while preserving validator version and input identity. It must define recipes and output provenance without treating structural validation as rights, qualification, eligibility, approval, publication, or production readiness. Real provider work still requires explicit owner selection.

POST-A–E BINARY VALIDATION SHIFT 3 — PASS
BINARY ACQUISITION BOUNDARY — COMPLETE
BINARY INTEGRITY — COMPLETE
STRUCTURAL VALIDATION FOUNDATION — COMPLETE
DURABLE VALIDATION EVIDENCE — COMPLETE
STORAGE SHIFTS 1–2 — PASS AND PRESERVED
A–E FOUNDATION — PASS AND PRESERVED
TRANSFORMATION LIFECYCLE — NOT STARTED
REAL PROVIDER SELECTION — OWNER DECISION OPEN
OWNER INTERVENTION — NONE
