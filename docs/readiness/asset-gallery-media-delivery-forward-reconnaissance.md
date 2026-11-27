# Asset Gallery Media Delivery Forward Reconnaissance

Date: 2026-09-08  
Authority: owner-authorized read-only reconnaissance after the pending Customer Presentation shift  
Scope: report only. No application, schema, migration, test, provider, production, or deployment action occurred.

## 1. Verified current baseline

The linked storefront worktree is `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`, branch `codex/pre-v1f-canonical-convergence`, at `e286eba14d7d515a48dc4bd2845feefd8183c927`. Its protected dirty/untracked state is intentional and was preserved.

Certified implementation evidence remains 204/204 integrated tests across 17 explicit files, 22 migrations, complete Publication Authority, and complete Gallery Retrieval. Customer Presentation is planned as migration 23 but is not implemented and was not assumed to exist. The approved execution pack remains the authoritative design for that pending shift.

## 2. Current storage/byte path

The existing trustworthy binary path is:

1. `GalleryAsset` records exact tenant, master version, optional derivative, checksum, MIME, byte size, and opaque storage reference.
2. `GalleryStorageOperation` records a provider-neutral storage lifecycle. Only `VERIFIED` contains the reference, receipt, observed checksum/MIME/byte size, and verification evidence.
3. `GalleryDurableStorageAdapter` in `lib/gallery/durable-storage.ts` provides tenant-scoped `put`, `head`, bounded `get`, and `delete` operations through opaque adapter and storage references.
4. `CloudflareR2GalleryStorageAdapter` in `lib/gallery/cloudflare-r2-storage-adapter.ts` implements that adapter using R2/S3 commands, bucket/key derivation, environment credentials, and SDK types. Those details stay adapter-local.
5. `GalleryDurableStorageBinaryAcquisitionPort` adapts a verified storage object to `GalleryBinaryAcquisitionPort`, bounds reads, checks tenant/reference/adapter identity, and rechecks checksum, MIME, and length.
6. `GalleryBinaryValidationService` validates acquired bytes and persists validation truth.
7. Transformation execution, output storage/read-back verification, output ingestion, output validation, and `GalleryTransformationDerivativeService` register exact derivative/asset provenance.
8. `PrismaGalleryRepository.getAssetLineage` and `GalleryRetrievalService` return trusted-server lineage. Retrieval joins `GalleryPublicationAuthorityService.read`; publication then independently states `NOT_PUBLISHED`, `PUBLISHED`, or `WITHDRAWN`.

This is provider-neutral through `GalleryDurableStorageAdapter`, `GalleryBinaryAcquisitionPort`, and stored opaque references. R2 is only the present adapter implementation and is not a delivery contract.

## 3. Reusable contracts

| Contract/file | Future delivery use | Boundary |
| --- | --- | --- |
| `lib/gallery/repository.ts` / `PrismaGalleryRepository.getAssetLineage` | Exact tenant, asset, master/version, derivative identity. | No customer DTO or raw storage field passes through. |
| `lib/gallery/publication-authority.ts` | Observe exact live publication state. | Delivery never decides or mutates publication. |
| Pending Customer Presentation service | Resolve opaque `mediaId`, READY state, curated context, and exact asset binding. | It supplies presentation eligibility, never bytes. |
| `lib/gallery/storage.ts` | Require VERIFIED durable-storage state and exact observed metadata. | Receipts/evidence stay internal. |
| `lib/gallery/durable-storage.ts` | Provider-neutral bounded byte acquisition and integrity recheck. | Existing adapter is server-only; it does not issue browser URLs. |
| `lib/gallery/binary-validation.ts` | Require VALID exact binary evidence. | Validation details do not become customer metadata. |
| `lib/gallery/transformation-derivative.ts` | Reuse immutable registered output lineage where the selected asset is a transformed derivative. | Do not infer delivery merely because a derivative exists. |

## 4. Delivery options analysis

| Option | Withdrawal/revocation | Provider neutrality | Browser/cost | V1 assessment |
| --- | --- | --- | --- | --- |
| A. Application/server media proxy | Re-evaluates all gates before each stream; cache lifetime can be deliberately bounded. | Strong: only neutral adapter is called. | App bears bandwidth; suitable for bounded initial product-artwork traffic. | Recommended. |
| B. Short-lived signed delivery URL | Existing URLs remain valid until expiry after withdrawal. | Requires an additional signing capability and policy per provider/CDN. | Efficient direct transfer, but expiry/replay/cache controls add complexity. | Defer. |
| C. Public immutable object URL | Cannot truthfully revoke cached/copied URLs and exposes storage/public-object policy. | Usually provider and bucket policy coupled. | Fast/cheap, weakest private/withdrawal behavior. | Reject for V1. |
| D. CDN-backed neutral delivery abstraction | Can be sound after a delivery gate and cache policy exist. | Possible, but needs a neutral distribution/purge/signing contract not present today. | Best future performance. | Future extension, not V1 foundation. |

## 5. Recommended V1 delivery architecture

Use an **authorization-aware application/server media proxy backed by a provider-neutral delivery service**. A browser requests an opaque `mediaId`; the endpoint passes it to a server-only delivery resolver. The resolver derives current eligibility, resolves the exact verified object internally, uses `GalleryDurableStorageAdapter.get`, revalidates the returned metadata/bytes against stored truth, and streams the result with a curated content type and conservative cache headers.

The browser never receives tenant/asset/master/derivative IDs, storage reference, adapter key, receipt, bucket, object key, SDK object, signed URL, or provider error. Do not have Customer Presentation return a delivery URL. The route itself is future work, not an approved implementation action in this reconnaissance.

## 6. Public/private delivery policy

Delivery permission should be **derived**, with only Customer Presentation's curated READY/RETIRED state persisted by its already-approved migration 23 design. Do not create a competing persisted publication or byte-delivery authority.

| State | Delivery rule |
| --- | --- |
| Internal/non-public asset | Deny. File existence and verified storage are insufficient. |
| Published customer-presentable asset | Allow only when exact presentation is READY, publication is currently PUBLISHED, all byte/lineage gates are true, and request resolves its opaque media identity. |
| Withdrawn asset | Deny on every new delivery request, regardless of object existence. |
| Historical version | Deny by default; allow only if an exact READY presentation is deliberately bound to that historical version and its exact publication remains PUBLISHED. |
| Derivative | Deny unless it is the exact presentation-bound derivative/asset and its registration, validation, and verified storage gates pass. |
| Future restricted/private asset | Do not design user entitlement now. Reserve an explicit policy discriminator and require a later owner-authorized entitlement layer before supporting it. |

Publication authority establishes public status; Customer Presentation establishes customer curation; media delivery evaluates whether bytes may be served now. They are distinct facts.

## 7. Media delivery eligibility

Fail closed in this order:

1. Validate opaque media request syntax, bounded method, and route context; never accept tenant, storage, adapter, or provider values from the browser.
2. Resolve `mediaId` server-side to one exact tenant-scoped Customer Presentation record. Require state `READY`.
3. Resolve exact presentation-bound asset/master/version/derivative lineage. Reject substitutions, missing rows, and cross-tenant identity.
4. Read current exact Publication Authority. Require an established `PUBLISHED` state; `NOT_PUBLISHED`, missing, and `WITHDRAWN` deny.
5. Require the selected asset's permitted role and exact derivative registration where a derivative is involved.
6. Require matching `VERIFIED` durable storage: same tenant, opaque reference, adapter key, checksum, MIME, and byte length.
7. Require a matching `VALID` binary validation and, for transformed output, exact output-validation/registration lineage.
8. Acquire through the selected neutral adapter with an explicit maximum byte count. Recheck returned metadata, length, and checksum before streaming.
9. Apply the delivery policy and response cache policy. Any missing, uncertain, invalid, stale, or mismatched fact denies delivery without a fallback object.

## 8. Provider-neutral delivery contract

The smallest future NRDC contract should be server-only and have three results: `AVAILABLE`, `NOT_AVAILABLE`, and `UNAVAILABLE` (for bounded transient acquisition failure). It accepts an opaque media request identity and trusted request context, not raw lineage input.

`AVAILABLE` may carry only: stream/body, exact validated content type, exact byte length, a content-integrity value for internal response construction, disposition (`inline`), cache policy, and an opaque revocation/cache generation token. `NOT_AVAILABLE` must be externally indistinguishable for absent, forbidden, unpublished, withdrawn, and guessed identities. `UNAVAILABLE` should map to a generic retryable response without provider details.

Internally the resolver may use tenant, exact gallery identity/version, derivative identity, verification/validation truth, and opaque delivery reference. It must never expose raw R2 bucket/key, credentials, SDK values, storage receipt/reference, transformation evidence, or provider diagnostics.

## 9. Viewer requirements crosswalk

The later Master Artwork Viewer needs a stable opaque media identity per curated item; customer labels, alt text, caption/accessibility text, role/order/group/locale/edition context from Presentation; and independently addressable, correctly typed image delivery. A carousel needs several exact media identities; previous/next and thumbnails need ordered presentation lists; fullscreen, zoom, pan, pinch, double-tap, and reset need intrinsic image delivery with byte/MIME integrity and no delivery-layer redesign.

Delivery V1 should support inline images, bounded image sizes, `Content-Type`, `Content-Length`, conservative cache controls, and opaque per-item request identities. It need not add image transforms, ranges, responsive variants, client behavior, UI, or viewer routes now. National-edition and production-method context remain curated/presentation facts; delivery only serves the eligible media identity.

## 10. Cache/revocation semantics

Eligibility is evaluated for each origin request. Withdrawal, presentation retirement, supersession, missing object, invalid validation, or storage mismatch stops new origin responses immediately after the state change is observable to the application.

Browser and intermediary cache entries cannot be recalled. V1 must therefore use conservative private/no-store behavior for restricted future policy and a short, explicit cache lifetime for ordinary public artwork. Do not claim instantaneous revocation for already-cached or downloaded bytes. A later CDN phase needs versioned opaque delivery identities plus bounded TTL and a purge/revalidation policy before stronger revocation claims are valid.

Superseding a master/derivative does not silently change an old media identity. That identity either remains exactly eligible under the historical policy or returns unavailable; it never switches to a newer object by inference.

## 11. Security/abuse boundary

Require server-side media-ID resolution, tenant-scoped database queries, exact composite identity checks, uniform unavailable responses, allow-listed content types, maximum byte limits, bounded acquisition timeout/cancellation, checksum/length verification, and no provider error serialization. Do not build storage keys from browser paths; use persisted opaque references only after authorization. Do not pass browser tenant IDs, asset IDs, versions, derivative IDs, adapter keys, or storage references into repository/storage queries.

Apply ordinary route-layer rate limiting and request-size/method controls when the endpoint is implemented. Consider same-origin/referrer policy and standard image CSP as application policy, but do not promise hotlink prevention without a concrete session/token policy. This is product-artwork delivery, not DRM.

## 12. Schema/migration assessment

**Expected media-delivery migration: NONE.** Customer Presentation migration 23 supplies persisted curation and opaque media identity. The recommended V1 derives delivery eligibility from existing exact asset/lineage, publication, storage, validation, and presentation records. A delivery endpoint/service and focused test/config can be additive code.

An additive migration becomes justified only if implementation proves that existing records cannot deterministically resolve the exact verified/validated object for a presentation-bound asset, or if the owner later authorizes persisted delivery grants, variants, entitlement, CDN invalidation, or audit state. Do not call that migration 24 until that proof exists.

## 13. Future test matrix

The focused disposable-PostgreSQL suite should cover: unpublished denial; withdrawn denial; wrong tenant; wrong master version; wrong derivative; malformed/guessed media ID; nonexistent object; object existing but not eligible; invalid binary; unverified output; stale delivery identity; superseded version; presentation DRAFT/RETIRED denial; exact READY/PUBLISHED allow; provider identifier leakage; raw object-key/receipt leakage; delivery after withdrawal; replay where caching/token behavior creates state; cache/revocation headers and truthful already-cached limitation; exact MIME/content length identity; checksum/byte mismatch; acquisition timeout/uncertainty; no cross-tenant enumeration; and transformed-derivative registration substitution.

Use deterministic adapters for most cases and an adversarial adapter for bad metadata, mismatch, timeout, and missing-object paths. The suite must prove only the safe response contract; it must never connect to R2.

## 14. Command/harness map

Likely additive files after Customer Presentation closes:

- `lib/gallery/media-delivery.ts`
- `lib/gallery/prisma-media-delivery-repository.ts` only if the existing presentation/repository seam needs a narrowly scoped reader
- a future server route file chosen after the active Next.js route convention is re-read
- `tests/unit/gallery-media-delivery.postgres.integration.test.mjs`
- `vitest.gallery-media-delivery-postgres.config.ts`
- `docs/readiness/asset-gallery-media-delivery-closure.md`

Use the existing focused fixture pattern: `PrismaClient`, explicit disposable-database and user identity check, tenant-separated seeded lineage, deterministic/adversarial `GalleryDurableStorageAdapter`, `afterAll` disconnect, and a literal single-file Vitest include. Verify current Next.js documentation in `node_modules/next/dist/docs/` before choosing any route implementation.

Likely Windows commands after authorization are:

```powershell
npx.cmd prisma validate
npx.cmd prisma generate
npx.cmd vitest run --config vitest.gallery-media-delivery-postgres.config.ts
npx.cmd tsc --noEmit --incremental false
npx.cmd eslint lib/gallery/media-delivery.ts tests/unit/gallery-media-delivery.postgres.integration.test.mjs vitest.gallery-media-delivery-postgres.config.ts
npx.cmd prisma migrate status
git -c safe.directory='D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1' -C 'D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1' diff --check
```

No Prisma deployment command is expected for the derived V1 design. Do not run tests, migrations, provider calls, or route builds in this reconnaissance.

## 15. Command corrections

Four corrections are fixed now:

1. Do not specify or run a migration 24 command: no migration is currently justified.
2. Use a dedicated literal Vitest config rather than adding a package script.
3. Keep `npx.cmd tsc --noEmit --incremental false`; this avoids Windows incremental-artifact/lock ambiguity.
4. Re-read the installed Next.js documentation before route work; do not assume a legacy image/route convention.

## 16. Expected implementation size

**BOUNDED MEDIUM.** The service has a compact surface, but must correctly compose tenant isolation, pending presentation, exact historical lineage, live publication, verified storage, binary validation, safe streaming, cache truth, and adversarial tests. Provider configuration, CDN, image variants, delivery grants, and viewer UI are excluded.

## 17. One-shift / split decision

Use **SPLIT** ordered shifts:

1. Customer Presentation Projection plus curated metadata (pending migration 23).
2. Media Delivery Foundation: derived eligibility resolver, neutral byte acquisition/stream contract, one endpoint, focused/integrated evidence, and closure report.
3. Master Artwork Viewer and any responsive-image/CDN optimization only after delivery evidence closes.

A post-Customer-Presentation execution pack is useful because migration 23's actual public projection/read interface must be verified before the delivery file map and exact tests are finalized.

## 18. Dependencies on Customer Presentation

Media Delivery depends on the implemented presentation reader exposing a server-only way to resolve one opaque `mediaId` to its exact tenant, master/version, asset, optional derivative, READY state, and customer-safe presentation context. It also depends on the guarantee that `mediaId` is opaque and does not encode storage/provider data.

Delivery must not derive curation from publication alone, and Presentation must not create delivery URLs. If migration 23 changes the approved exact asset binding or media-id semantics, regenerate this delivery plan from the completed implementation rather than force this report's proposed seam.

## 19. Stop conditions

Stop future implementation and return to owner review if delivery needs direct R2 configuration, public bucket/object policy, credentials, signed URLs, a second unrelated migration, backfill, persisted byte-delivery authority, customer entitlement policy, changed publication transitions, relaxed validation/storage proof, raw storage identifiers in the client, an unbounded proxy, a claimed instant cache purge, or a production/provider action.

Also stop if Customer Presentation cannot resolve exact historical identity, if the storage/validation proof cannot be mapped to the presentation-bound asset, or if an unavailable response would reveal tenant or object existence.

## 20. Owner intervention

No owner decision is required for this reconnaissance. Before a later private/restricted-media, signed-URL, CDN, public-object, provider configuration, production migration, or deployment phase, explicit owner authorization remains required.

```text
MEDIA DELIVERY FORWARD RECONNAISSANCE — PASS
CURRENT IMPLEMENTED BASELINE — 204/204 PASS
CURRENT MIGRATION COUNT — 22
CUSTOMER PRESENTATION IMPLEMENTATION — PENDING
EXPECTED CUSTOMER PRESENTATION MIGRATION — 23
RECOMMENDED MEDIA DELIVERY ARCHITECTURE — AUTHORIZATION-AWARE APPLICATION/SERVER MEDIA PROXY BACKED BY A PROVIDER-NEUTRAL DELIVERY SERVICE
PUBLIC/PRIVATE DELIVERY POLICY — MAPPED
MEDIA DELIVERY ELIGIBILITY — MAPPED
PROVIDER-NEUTRAL CONTRACT — MAPPED
VIEWER DELIVERY REQUIREMENTS — MAPPED
EXPECTED MEDIA-DELIVERY MIGRATION — NONE
EXPECTED IMPLEMENTATION SIZE — BOUNDED MEDIUM
IMPLEMENTATION SHAPE — SPLIT
COMMAND DEFECT SCRUB — 4
POST-CUSTOMER-PRESENTATION EXECUTION PACK NEEDED — YES
OWNER INTERVENTION — NONE
```
