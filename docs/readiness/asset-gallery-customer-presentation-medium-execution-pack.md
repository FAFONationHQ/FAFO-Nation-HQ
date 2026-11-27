# Asset Gallery Customer Presentation Medium Execution Pack

Date: 2026-09-08  
Authority: owner-approved customer-presentation Medium launch preparation  
Execution status: preparation only; no application, schema, migration, test, provider, or production action was performed.

## 1. Verified baseline

The linked storefront worktree is `D:\Devlopment\Iron Maple\Repositories\FAFO-Nation-HQ-storefront-v1`, on `codex/pre-v1f-canonical-convergence` at `e286eba14d7d515a48dc4bd2845feefd8183c927`. It contains protected pre-existing changes and untracked artifacts. Preserve every existing change.

The current integrated Gallery/editor baseline is 204/204 passing across 17 explicit files. Prisma reports 22 migrations and the named local disposable database is up to date. Migration 22 is `20260908007000_gallery_publication_authority`.

The approved next shift is a server-side Customer Presentation Projection plus curated presentation/accessibility metadata foundation. It creates no customer route, no delivery endpoint, no provider URL, no Storefront wiring, and no Gallery UI.

## 2. Exact file map

| Path | Action | Purpose |
| --- | --- | --- |
| `prisma/schema.prisma` | modify | Add the two presentation models and their exact tenant/asset/master-version relations. |
| `prisma/migrations/20260908008000_gallery_customer_presentation/migration.sql` | add | Migration 23: presentation and immutable presentation-event tables, constraints, indexes, and state guards. |
| `lib/gallery/customer-presentation.ts` | add | Server-only presentation types, repository contract, service, validation, transition/CAS/idempotency logic, and customer-safe projection. |
| `lib/gallery/prisma-customer-presentation-repository.ts` | add | Prisma implementation of the contract with tenant/permission filtering and exact lineage joins. |
| `tests/unit/gallery-customer-presentation.postgres.integration.test.mjs` | add | Disposable-PostgreSQL behavioral proof. |
| `vitest.gallery-customer-presentation-postgres.config.ts` | add | Literal focused-test include. |
| `docs/readiness/asset-gallery-customer-presentation-medium-closure.md` | add | Result/evidence report after the approved implementation shift. |

No other file is authorized for this Medium shift. In particular, do not modify `lib/gallery/retrieval.ts`, `lib/gallery/publication-authority.ts`, durable-storage adapters, Gallery pages, Storefront pages, catalog configuration, package scripts, provider configuration, or existing migrations.

## 3. Exact reuse map

| Existing contract | Reuse | Boundary |
| --- | --- | --- |
| `GalleryPublicationAuthorityService.read` | Read authoritative live state for the exact asset. | Never decide, republish, or alter authority from presentation code. |
| `PrismaGalleryRepository.getAssetLineage` | Verify tenant, master, version, derivative, and asset lineage. | Presentation establishes an exact existing asset only. |
| `GalleryRetrievalService.getAssetAuthority` | Trusted-server source for raw eligibility context when needed. | Do not expose or return its internal authority object. |
| Publication authority state/version semantics | Reuse observed `PUBLISHED` requirement and exact identity. | Presentation state is separate from publication state. |
| Existing CAS/event idiom | Reuse expected-version plus stable operation-id/fingerprint behavior. | A retry identity must not be derived from expected version alone. |
| Existing Postgres integration fixtures | Reuse disposable DB identity check, tenant-separated fixture style, and cleanup. | Add a dedicated literal config; do not broaden existing test files. |

## 4. Customer-safe field allow-list

The sole future customer projection may contain only: opaque `presentationId`, opaque `mediaId`, curated `title`, optional `shortLabel`, required `altText`, optional `caption`, optional `accessibilityDescription`, `role`, optional `groupKey`, `displayOrder`, `locale`, optional `editionLabel`, and a derived availability token (`AVAILABLE` only when all read-time gates are satisfied; otherwise absent).

`mediaId` identifies a later approved delivery abstraction. It is not a URL, key, reference, credential, byte stream, or retrieval instruction.

## 5. Forbidden/internal field map

Never emit customer-facing values for tenant ID, master ID, master version, asset ID, derivative ID, storage reference, object key, bucket, provider, adapter key, URL, signed URL, checksum, MIME type, byte size, registrations, operation IDs, request fingerprints, execution IDs, validation IDs, provenance, rights, qualification, eligibility, publication authority ID/version/event history, actor/subject ID, timestamps, or raw retrieval/lineage objects.

Do not import `cloudflare-r2-storage-adapter.ts` or any durable-storage implementation into the presentation projection.

## 6. Presentation metadata shape

Use two models in migration 23.

`GalleryCustomerPresentation` has tenant-scoped opaque ID; exact `masterId`, `masterVersion`, and `assetId`; curated fields from the allow-list; `state` (`DRAFT`, `READY`, `RETIRED`); optimistic `version`; and created/updated timestamps. It has composite foreign keys to the exact `GalleryAsset` identity and exact `GalleryMasterVersion` identity. Apply tenant/asset uniqueness and indexes supporting tenant/state/order and exact asset lookup.

`GalleryCustomerPresentationEvent` is append-only. It records exact presentation/asset/master-version binding, stable `operationId`, request fingerprint, actor, action, previous/resulting state and version, immutable provenance, and time. Use uniqueness that makes a response-loss retry replay-safe.

Allowed transitions are establishment as `DRAFT`, `DRAFT` to `READY`, and `READY` to `RETIRED`. `RETIRED` is terminal. A presentation can be curated while draft, but the customer-safe projection is available only when the presentation is `READY` and live publication for the same exact asset is `PUBLISHED`.

## 7. Migration 23 execution map

Create only `20260908008000_gallery_customer_presentation`. It must contain both tables, tenant-scoped composite foreign keys, uniqueness/indexes, immutable-event protection, transition/version guards, and no backfill. It must not change Gallery asset, master, derivative, publication authority, storage, or catalog data.

Before any migration execution, inspect generated SQL and prove the local database identity is the disposable named test database. Use `prisma migrate deploy` only after that proof and migration review. Do not use `prisma migrate dev`, do not target production, and do not infer authorization for remote deployment.

## 8. Test-harness execution map

The focused test must use `PrismaClient`, verify the exact disposable database identity before setup, create two tenants and at least two exact lineage versions, and disconnect cleanly. Cover: tenant isolation; permission denial; create/replay with same operation identity; conflicting replay rejection; expected-version stale rejection; exact asset/master-version mismatch rejection; DRAFT invisibility; READY plus PUBLISHED availability; NOT_PUBLISHED invisibility; WITHDRAWN invisibility; READY to RETIRED disappearance; terminal-state rejection; projection allow-list; forbidden-field absence; and immutable event history.

The full integrated run becomes 18 explicit files: prepend `tests/unit/gallery-customer-presentation.postgres.integration.test.mjs` to the current 17-file Gallery/editor command. Record the measured result; do not declare 216/216 before execution.

## 9. Verified command set

Run from the linked storefront worktree:

```powershell
npx.cmd prisma validate
npx.cmd prisma generate
npx.cmd vitest run --config vitest.gallery-customer-presentation-postgres.config.ts
npx.cmd tsc --noEmit --incremental false
npx.cmd eslint lib/gallery/customer-presentation.ts lib/gallery/prisma-customer-presentation-repository.ts tests/unit/gallery-customer-presentation.postgres.integration.test.mjs vitest.gallery-customer-presentation-postgres.config.ts
npx.cmd prisma migrate status
git -c safe.directory='D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1' -C 'D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1' diff --check
```

Then run the focused presentation file plus the current 17 explicit Gallery/editor files in one `npx.cmd vitest run` invocation. Run `npm.cmd ci --dry-run --ignore-scripts --offline` only if the closure scope requires lockfile evidence; this Medium shift should not modify dependencies or the lockfile.

## 10. Additional execution-pack corrections

Five corrections apply beyond the 22 prior preflight corrections:

1. Migration name is fixed as `20260908008000_gallery_customer_presentation`.
2. The baseline is 17 explicit files; the future integrated run is 18 and its pass count must be measured.
3. Use a dedicated literal Vitest config; do not add a package script for one focused test.
4. Use reviewed `migrate deploy` only after disposable-database identity proof; never `migrate dev`.
5. Treat withdrawal as terminal observed authority: presentation must disappear and must never alter or republish authority.

## 11. Safe implementation order

1. Re-verify worktree, branch, HEAD, dirty manifest, migration count, and disposable database identity.
2. Add the typed server-only presentation contract and Prisma repository without changing existing Gallery contracts.
3. Add migration 23 and inspect its generated SQL against the exact schema map.
4. Add the focused config and behavioral Postgres test.
5. Validate, generate Prisma client, apply only to the verified disposable database, run focused then integrated tests, typecheck, lint changed files, and check diff whitespace.
6. Write the closure report with actual command results, migration status, changed-file manifest, and unresolved items. Stop.

## 12. Interruption landing points

Safe stop A: before schema edit; report only.  
Safe stop B: contract/repository written, no migration applied; schema and tests unfinished.  
Safe stop C: migration reviewed but not applied; no database action.  
Safe stop D: migration applied only to named disposable database; focused evidence pending.  
Safe stop E: focused/integrated evidence complete; closure report only, with no UI, delivery, provider, or production action.

At every landing point, preserve protected changes and write the exact current state rather than inferring success.

## 13. Medium stop conditions

Stop and mark the shift blocked if any requested work requires a public route, customer UI, Storefront/catalog integration, bytes/URLs/download delivery, provider or storage access, price/order/checkout behavior, a second migration, a backfill, a changed publication state machine, a changed retrieval contract, a non-disposable database, unverified database identity, or an unresolved policy decision about customer delivery/rights.

Stop if a customer projection cannot be proven to omit every forbidden field, if `WITHDRAWN` content remains available, if a retry is not operation-identity safe, or if a transition needs a silent overwrite/merge.

## 14. Scope exclusions

This shift does not create a customer asset gallery, media endpoint, signed link, image optimization path, delivery policy, CDN/R2 access, UI copy, visual design, routes, navigation, catalog mapping, JSON-LD, provider call, production migration, deployment, or revenue/checkout functionality.

## 15. Ready-to-execute checklist

- [x] Exact baseline, branch, protected-state warning, and migration count mapped.
- [x] One permitted schema file and all additive files mapped.
- [x] Existing publication, lineage, retrieval, storage, and test contracts mapped for constrained reuse.
- [x] Customer allow-list and forbidden-field boundary specified.
- [x] Metadata/state/event design and migration-23 guardrails specified.
- [x] Focused and integrated behavioral harness mapped.
- [x] Windows command set, execution order, interruption points, and stop conditions specified.
- [x] No implementation or database action performed by this preparation shift.

```text
CUSTOMER PRESENTATION MEDIUM EXECUTION PACK — PASS
CURRENT INTEGRATED BASELINE — 204/204 PASS
CURRENT MIGRATION COUNT — 22
APPROVED NEXT SHIFT — CUSTOMER PRESENTATION PROJECTION + CURATED PRESENTATION / ACCESSIBILITY METADATA FOUNDATION
EXPECTED NEXT MIGRATION — 23
EXACT FILE MAP — COMPLETE
REUSE MAP — COMPLETE
CUSTOMER-SAFE ALLOW-LIST — COMPLETE
FORBIDDEN-FIELD MAP — COMPLETE
TEST HARNESS — MAPPED
PREVIOUS PREFLIGHT CORRECTIONS — 22
ADDITIONAL EXECUTION-PACK CORRECTIONS — 5
MEDIUM SAFE LANDING — READY
OWNER INTERVENTION — NONE
```
