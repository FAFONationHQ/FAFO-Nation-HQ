# Post-Publication Customer Presentation / Media Delivery Preflight

## 1. RESULT

**PASS.** The smallest safe next implementation is a **Customer Presentation Projection + curated Presentation/Accessibility Metadata Foundation**. It is one bounded Medium shift with one additive migration 23.

The unit must persist reviewed presentation metadata and exact asset/version binding, then expose a server-only customer-safe projection for **published** assets only. It must return an opaque presentation-media identity, never bytes, a URL, a storage reference, a provider key, or internal evidence. It must not implement delivery, public/private delivery policy, Viewer UI, Storefront integration, Commerce, or deployment.

## 2. VERIFIED BASELINE

- Repository: `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`.
- Branch: `codex/pre-v1f-canonical-convergence`.
- HEAD: `e286eba14d7d515a48dc4bd2845feefd8183c927`.
- The intentionally dirty protected worktree contains the closed Gallery, retrieval, publication, editor, and Storefront work. No unexpected unrelated mutation was observed.
- [Full build-day AAR](full-build-day-aar-2026-09-08.md) sets the planning baseline to 76–79% V1, central 78%.
- [Publication Authority closure](asset-gallery-publication-authority-shift.md) certifies 15/15 focused, 204/204 integrated, 22 migrations, protected audit PASS, production database untouched, and no deployment.
- Current `prisma migrate status` reports 22 migrations and an up-to-date disposable schema.

This preflight performed no product implementation, migration, test execution, provider call, production database action, or deployment.

## 3. CURRENT CUSTOMER-TRUTH BOUNDARY

`GalleryRetrievalService` is a trusted-server, tenant-scoped internal façade. It requires `custom-shop.operate` and returns exact design/master/version/derivative/asset lineage, internal qualification and eligibility evidence, publication view, checksum, byte count, opaque storage reference, provenance, operational identifiers, and transformation storage details.

That result is **not a customer DTO**. The following are internal-only and must never pass through a customer projection:

| Internal truth | Why it is not customer-safe |
| --- | --- |
| `tenantId`, asset/master/version/derivative internal identifiers | Tenant-internal identity and correlation |
| `storageReference`, adapter key, receipt, R2 object derivation | Provider/storage implementation boundary |
| checksum, byte count, engine/validation/operation IDs | Operational integrity/audit facts |
| provenance/evidence JSON and publication event fingerprint/subject | Audit/admin evidence |
| editor rights/consent and eligibility reasons | Editor-only authority and potentially sensitive detail |
| raw qualification coverage keys/product configuration identifiers | Internal compatibility mechanics |

The retrieval layer does correctly preserve exact current/historical identity and explicit `PUBLISHED` / `NOT_PUBLISHED` / `WITHDRAWN` publication truth. It supplies no customer label, caption, alt text, presentation role, display order, visibility policy, delivery reference, delivery authorization, URL, or cache semantics.

Customer-facing code must **not** consume retrieval directly.

## 4. PRESENTATION PROJECTION GAP

A customer-safe projection needs a separate, deliberately small contract:

```text
customer presentation ID
exact published asset + master/version + derivative binding
derived customer edition/version state
curated title, label, caption/description, alt text
presentation role and deterministic display order/group
opaque presentation-media ID (not storage reference)
customer-safe availability: AVAILABLE | UNAVAILABLE
customer-safe reason vocabulary only
```

The projection should read current authoritative facts but preserve their ownership:

- publication state remains owned by `GalleryPublicationAuthority`;
- design/master/version/derivative/asset identity remains owned by Gallery records;
- media bytes and provider behavior remain owned by the later delivery contract;
- catalog/product compatibility remains owned by the existing exact qualification model and later product-context projection;
- customer labels/accessibility text and rendition selection belong to the new presentation record.

The initial projection should expose only `AVAILABLE` when an exact presentation record is `READY` and its exact asset has publication state `PUBLISHED`. It should otherwise resolve fail-closed as `UNAVAILABLE` or tenant-safe absence. It must not expose a raw internal reason, silently substitute an asset/edition/version, or fall back from a withdrawn/historical presentation to current data.

## 5. PRESENTATION / ACCESSIBILITY METADATA GAP

No current model holds reviewed customer-facing content. A new record is required because deriving labels from opaque IDs, filenames, production provenance, static `galleryRecords`, or Storefront catalog imagery would fabricate customer truth.

Recommended migration-23 model: `GalleryCustomerPresentation`, tenant-scoped and anchored to exactly one immutable asset lineage:

| Field group | Purpose |
| --- | --- |
| tenant ID, presentation ID, exact asset/master/version/derivative IDs | Identity and tenant-safe exact binding |
| state: `DRAFT | READY | RETIRED`, version/CAS, timestamps | Curated presentation lifecycle independent of publication |
| title, short label, optional caption/description, required alt text, optional accessibility description | Customer copy and accessibility |
| role: `PRIMARY | DETAIL | ALTERNATE`, group key, display order | Viewer ordering/rendition intent, no media delivery |
| opaque `mediaId` | Stable future delivery lookup identity, not a URL/reference |
| locale key or fixed `en-CA` initial locale field | Future localization seam without claiming localization |
| provenance/audit reference | Internal curation accountability; not projected |

National edition and master/version identity should be derived from the bound Gallery lineage. A customer-facing edition label may be curated only when the owner approves it; do not duplicate internal IDs as labels. Production-method classification and compatibility summaries should remain outside this first unit because existing qualification is product-context-specific and editor-oriented.

Required Viewer metadata is therefore not yet available: title, concise label, alt text, caption, role, ordering/grouping, and an approved rendition selection. Migration 23 is necessary.

## 6. MEDIA DELIVERY GAP

The current `GalleryDurableStorageAdapter` has server `head`, bounded whole-object `get`, `put`, and `delete` operations keyed by tenant plus opaque storage reference. Its R2 implementation keeps bucket configuration, object-key derivation, SDK calls, and credentials inside the adapter.

It is validation/recovery infrastructure, not a browser media contract. It has no:

- authorized customer acquisition;
- opaque public delivery identity;
- HTTP response/streaming semantics;
- cache headers or cache-key policy;
- signed temporary delivery;
- public-object policy;
- expiry/revocation behavior;
- withdrawal-aware delivery gate;
- rendition-size selection;
- customer-facing error vocabulary.

The first Viewer cannot safely choose server-proxied, signed, or public immutable delivery yet. The later delivery preflight must choose the mechanism only after public/private policy, traffic/rendition sizing, and revocation/cache requirements are approved. The current whole-object adapter `get` is bounded operational retrieval and is not sufficient evidence for unrestricted large-artwork browsing.

## 7. PUBLIC / PRIVATE POLICY GAP

`PUBLISHED` is **not sufficient** to make bytes deliverable. Publication authority says only that an exact asset/version is published; it intentionally does not grant media delivery, Storefront availability, Commerce availability, rights, qualification, or storage access.

A later delivery rule must require at least:

```text
exact tenant + exact presentation-media identity
presentation state READY
publication state PUBLISHED
exact asset/master/version/derivative binding still intact
a customer-delivery policy permitting the requested audience/rendition
a verified/valid binary and the selected approved rendition
not withdrawn, retired, stale, cross-edition, or cross-tenant
```

Rights and production qualification must remain separate authority. They may constrain later policy when owner-approved, but their current `EDITOR_REFERENCE` and exact editor product-context facts cannot be silently promoted into delivery permission.

## 8. VIEWER READINESS

The approved Master Artwork Viewer requires arbitrary master count, active image, thumbnails/carousel, navigation, mobile gestures, fullscreen, zoom/pan, labels, accessibility, national-edition awareness, production-method/compatibility visibility, and a product link.

Current backend supports exact internal master/version/derivative retrieval and pagination, but lacks all customer projection metadata and all delivery capability. Existing Gallery routes are truthful placeholders; the build flow reports `galleryRecords` as empty. The current catalog has a `FAFO Trades` destination marked `COMING_SOON`.

| Viewer requirement | Status |
| --- | --- |
| Exact master/version and historical truth | Available internally |
| Arbitrary-count internal pagination | Available |
| Curated labels, alt text, ordering, roles | Missing |
| Customer-safe projection | Missing |
| Customer media delivery/rendition URL or stream | Missing |
| National edition label | Missing curated label |
| Customer compatibility/product classification | Missing customer projection |
| Viewer interactions/UI | Not started |
| Storefront consumer route/data binding | Not started |

**Direct Viewer implementation is not ready.**

## 9. STOREFRONT CONSUMER PATH

The approved future path is:

```text
FAFO Trades
→ Roughneck Nation
→ Canada / USA
→ national collection
→ Master Artwork Viewer
→ product classifications
→ product
→ compatible masters/options
```

The current Storefront catalog only truthfully exposes `FAFO Trades` as `COMING_SOON`; it has no persisted Gallery identity, national-series mapping, customer presentation reader, media contract, or compatibility summary.

The first truthful future consumer needs a Gallery presentation reader that can list customer-safe ready presentations by a separately defined collection/design/edition context. This preflight does not create that catalog mapping. The recommended shift creates only the exact presentation record/projection seam so a later collection reader and Viewer have a lawful data contract.

## 10. RECOMMENDED NEXT IMPLEMENTATION

**Customer Presentation Projection + Curated Presentation/Accessibility Metadata Foundation.**

Implement one tenant-scoped repository/service and migration 23 that:

1. persists curated customer presentation records against exact asset/master/version/derivative lineage;
2. starts records in `DRAFT`, with explicit CAS-protected `READY` and `RETIRED` transitions;
3. requires a deliberate `mediaId`, reviewed title/label/alt text, role and order before `READY`;
4. projects only a redacted customer-safe view;
5. joins live publication authority at read time and makes a ready record unavailable when its exact publication is not `PUBLISHED`;
6. contains no bytes, URL, signed URL, storage reference, adapter/provider field, media route, Viewer, Storefront code, or Commerce behavior.

This is option **E**, the bounded combination of A and B. Metadata alone would create durable content with no safe consumer boundary; projection alone would have no truthful customer labels/accessibility/rendition selection. Together they are a coherent atomic authority layer.

## 11. WHY THIS IS THE SMALLEST SAFE UNIT

- It adds the missing customer-content authority without conflating it with publication or media delivery.
- It establishes a stable opaque media identity before a delivery mechanism is selected.
- It gives the later Viewer a lawful metadata shape while leaving rendering and bytes out of scope.
- It allows explicit retirement and fail-closed behavior when publication changes.
- It requires exactly one Gallery-local schema addition and one focused suite.
- Combining media delivery would introduce separate policy, HTTP/cache, provider, security, and operational concerns. Combining Viewer or Storefront would add UI and product-context contracts before trustworthy data exists.

## 12. MIGRATION REQUIREMENT

**YES — one additive migration 23 is required.**

There is no current authoritative presentation metadata record, curation state, customer-safe opaque media identity, title, alt text, role, ordering, locale seam, or lifecycle. A configured/static object would not be durable, tenant-safe, auditable, or exact-version bound.

Migration 23 must be additive after `20260908007000_gallery_publication_authority`. It should use tenant-qualified foreign keys with restrict deletion, unique exact asset binding, tenant-local media/presentation identity uniqueness, state/order indexes, immutable identity/copy fields, and a narrow lifecycle trigger. It must not modify migrations 1–22.

## 13. REUSABLE CONTRACTS / FILES

| Need | Existing reuse point |
| --- | --- |
| Tenant authorization and identifier validation | `GalleryAccess`, `authorize(..., "custom-shop.operate")`, Gallery ID grammar |
| Exact Gallery lineage | `PrismaGalleryRepository.getAssetLineage`, `GalleryAssetLineageRecord` |
| Current/historical retrieval and pagination | `GalleryRetrievalService` |
| Publication state and event/replay/CAS patterns | `GalleryPublicationAuthorityService`, `PrismaGalleryPublicationAuthorityRepository` |
| Lifecycle, history trigger, transaction/CAS conventions | Gallery storage, binary validation, transformation, and publication migrations |
| Customer-safe Storefront boundary style | `CatalogReader` / typed catalog ports; only as an interface pattern, not as a source of Gallery truth |
| Existing browser/UI placeholders | `app/custom-shop/gallery/page.tsx`, `app/media/gallery/page.tsx`, build gallery route; remain untouched |
| Focused tests | `tests/unit/gallery-publication-authority.postgres.integration.test.mjs`, `tests/unit/gallery-retrieval.postgres.integration.test.mjs` |
| Final regression | Current 17-file, 204-test command in the publication closure |
| Tooling | `npm.cmd`, `npx.cmd`, PowerShell `Get-Content -LiteralPath` for bracketed paths |

## 14. TEST-HARNESS PLAN

Create a focused PostgreSQL presentation suite/config, then prepend it to the existing 17-file/204-test regression. It must cover:

- DRAFT presentation never appears as available;
- READY + PUBLISHED exact asset appears with only safe projected fields;
- WITHDRAWN/NOT_PUBLISHED makes the exact presentation unavailable;
- a published historical version cannot substitute its current version;
- foreign tenant, malformed ID, wrong edition, forged lineage, and missing asset fail closed;
- a ready record cannot bind to an unvalidated/unregistered/nonexistent lineage;
- missing required title/label/alt text/role/order/media ID cannot become READY;
- projection omits tenant ID, storage reference, adapter key, receipt, checksum, byte count, provenance, operation IDs, raw rights/qualification/eligibility, and provider terms;
- a `PRESENTATION_ASSET`, derivative, validation, qualification, or eligibility result alone does not establish customer presentation;
- stale state/write race yields a typed stale outcome; exact operation retry is stable and changed material conflicts;
- current-version rollover never mutates historical presentation or creates a fallback;
- reads are deterministic and observational.

Retain the publication and retrieval suites unchanged. The implementation should run Prisma generate/validate/migrate status, TypeScript, affected-file ESLint, package/lock integrity, `git diff --check`, and a fresh protected-manifest comparison.

## 15. COMMAND DEFECT SCRUB

**22 concrete corrections** for the future Medium prompt:

1. Target the linked `FAFO-Nation-HQ-storefront-v1` worktree, not the parent checkout.
2. Verify branch `codex/pre-v1f-canonical-convergence`, HEAD `e286eba...`, and protected dirty state before edits.
3. Start from 204/204 tests and 22 migrations, not 189/189 and 21.
4. Capture a fresh protected manifest; do not reinterpret the prior 108-file manifest as current complete inventory.
5. Add migration after `20260908007000_gallery_publication_authority`; do not rewrite migrations 1–22.
6. Do not consume `GalleryRetrievalService` output as a customer DTO.
7. Do not expose its tenant IDs, storage references, checksums, provenance, operation IDs, rights, qualification, or eligibility fields.
8. Do not treat `PUBLISHED` as media-delivery authorization.
9. Do not treat a derivative, `PRESENTATION_ASSET` role, verified storage, VALID binary, rights, qualification, or editor eligibility as presentation readiness.
10. Bind one presentation row to one exact tenant/asset/master/version/derivative lineage.
11. Derive edition/version identity from exact lineage; do not duplicate internal identity into display copy.
12. Require reviewed title, label, alt text, role, display order, and opaque media identity before READY.
13. Keep customer copy in a separate presentation record; do not use filename/provenance/static `galleryRecords`.
14. Give presentation state its own DRAFT/READY/RETIRED lifecycle; publication stays independently owned.
15. Read live publication state at projection time; withdrawal must fail closed without mutating history.
16. Use stable operation/fingerprint plus expected-version CAS for curation mutations; expected version alone is insufficient for response-loss safety.
17. Do not add bytes, URL, signed URL, response headers, cache policy, or a media route.
18. Keep R2 bucket, object-key construction, SDK, receipt and credentials inside its adapter.
19. Do not add Viewer, Storefront/catalog, product compatibility, checkout, Commerce, or deployment code.
20. Preserve historical exact-version records; never resolve a missing historical presentation to current.
21. Build a dedicated focused Vitest config and append it to the 17-file regression rather than replacing an inherited suite.
22. Use `npm.cmd`/`npx.cmd` and `Get-Content -LiteralPath` on Windows; do not use unquoted bracket paths.

## 16. CAPACITY / SAFE-LANDING ASSESSMENT

**BOUNDED MEDIUM.** The unit crosses one new durable authority boundary and one projection contract, requires migration 23, lifecycle/immutability/CAS hardening, and adversarial PostgreSQL coverage. It has no provider I/O or UI, which keeps it materially smaller than delivery or Viewer work.

It is conditionally safe for a partially depleted five-hour window only if the implementation stops at the stated boundary and begins with a fresh protected-manifest gate. If the remaining capacity is small enough that full regression, migration certification, and protected audit cannot complete, defer rather than leave it partially closed.

## 17. SCOPE EXCLUSIONS

Do not implement:

- media bytes, server proxy, signed URL, public-object access, cache/expiry, CDN, or delivery route;
- public/private delivery policy;
- Master Artwork Viewer, carousel, zoom, fullscreen, mobile gesture, or any UI;
- Storefront collection/catalog/product integration;
- production-method label or compatibility summary projection;
- rights/consent, qualification, editor eligibility, provider qualification, Commerce availability, pricing, checkout, provider submission;
- production database access/migration, credentials, deployment, commit, reset, clean, stash, restore, rebase, or branch switch.

## 18. OWNER DECISIONS IF ANY

**NONE to implement the bounded foundation.** The first records can require explicitly supplied curated values rather than inventing them. Before later media delivery, Viewer, or Storefront integration, the owner must decide audience/public-private policy, rendition classes, cache/revocation expectations, localization policy, customer compatibility wording, and final product-collection mapping.

## 19. NEXT DEPENDENCY AFTER RECOMMENDED SHIFT

A separately authorized **public/private media delivery policy and provider-neutral delivery contract** follows. It must consume the opaque presentation-media identity and live presentation/publication availability, then decide delivery mechanism before any Viewer implementation. Viewer and Storefront Gallery integration remain downstream of that contract.

```text
POST-PUBLICATION CUSTOMER-PRESENTATION PREFLIGHT — PASS
CURRENT INTEGRATED BASELINE — 204/204 PASS
CURRENT MIGRATION COUNT — 22
PUBLICATION AUTHORITY — PASS AND PRESERVED
RECOMMENDED NEXT IMPLEMENTATION — CUSTOMER PRESENTATION PROJECTION + CURATED PRESENTATION/ACCESSIBILITY METADATA FOUNDATION
EXPECTED SHIFT SIZE — BOUNDED MEDIUM
MIGRATION REQUIRED — YES, ONE ADDITIVE MIGRATION 23
DIRECT VIEWER IMPLEMENTATION READY — NO
STOREFRONT INTEGRATION READY — NO
SAFE LANDING IN CURRENT PARTIAL WINDOW — CONDITIONAL
COMMAND DEFECT SCRUB — 22
OWNER INTERVENTION — NONE
```

