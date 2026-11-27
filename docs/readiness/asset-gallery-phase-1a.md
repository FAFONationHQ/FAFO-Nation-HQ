# ASSET / GALLERY PIPELINE — PHASE 1A IMPLEMENTATION REPORT

Date: 2026-09-07

## A. Result

ASSET / GALLERY PIPELINE — PHASE 1A PASS.
READY FOR NEXT ASSET / GALLERY PIPELINE SLICE.

This completes only the authoritative asset contract foundation.

## B. Verified starting checkpoint

Repository: D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1
Branch: codex/pre-v1f-canonical-convergence
HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927

Verified worktree/root, branch/HEAD, and intentionally dirty status. Phase 1B-2B report and all three implementation modules were present. Narrow domain/store contract searches found no existing editor-assets implementation. Captured SHA-256 baselines for all 36 existing dirty/untracked files before editing. Earlier canonical editor and persistence/autosave checkpoints remain protected.

## C. Files inspected

- lib/domain/editor.ts: canonical product/master/reference identity contracts and validation seams.
- lib/domain/consent.ts: purpose-specific consent, latest-decision selection, revocation precedence.
- lib/domain/custom-shop.ts: independent CUSTOM_SHOP_GALLERY publication-consent boundary and existing evidence-reference pattern.
- lib/store/build.ts: GalleryAssetRights, Gallery asset/record compatibility vocabulary, and existing application restrictions.
- lib/catalog/port.ts: catalog transport identities; presentation/product slugs are not production qualification.
- Narrow name/symbol searches under lib/domain, lib/store and focused test paths; Phase 1B-2B report/module presence checks. No unrelated inventory or database inspection.

## D. Existing contracts reused

Reuses EditorMasterReference and EditorProductBinding directly. Reuses GalleryAssetRights through a type-only import, without importing storefront records or executing presentation compatibility helpers. Reuses ConsentPurpose, ConsentDecision, and hasActiveConsent unchanged. Existing broad Gallery compatibility tokens cannot qualify a production tuple; the new qualification seam binds the canonical product/method/configuration/surface/edition identities instead. Evidence hooks follow the existing evidence-reference convention without introducing a provenance platform.

## E. Files created

- lib/domain/editor-assets.ts
- tests/unit/editor-assets.test.mjs
- docs/readiness/asset-gallery-phase-1a.md (this report)

## F. Files modified

No preexisting files modified. No changes to editor domain, store/catalog, persistence, autosave, schema, migrations, or existing tests.

## G. Asset identity model

EditorAssetIdentity extends the canonical EditorMasterReference with required asset/file identity. Design, edition, production-master ID, master version, derivative, file, and optional provider qualification reference remain separate fields. Identity collisions/substitutions and mismatched references are rejected. No image comparison, visual deduplication, generated identities, or provider-ID promotion occurs.

Parent #4 owns lineage. Parent #19 owns catalog identity. Parents #2/#18 supply qualification. Parent #48 retains provider binding. Parent #22 presentation is not eligibility authority. Separate lineage, rights-assessment, and qualification records prevent one combined mutable asset object from becoming a competing authority.

## H. National-edition separation

National edition is compared explicitly between the requested reference, authoritative lineage, and product/qualification context. Canadian and American masters do not become interchangeable. Commerce region, currency, fulfillment destination, pricing, and checkout are not identity inputs; prohibited commerce context is rejected. No conversion, pricing, or destination inference.

## I. Rights/consent model

An explicit, tenant/reference-scoped EDITOR_REFERENCE rights assessment is required. Only ALLOWED plus REUSABLE_FAFO_ASSET can pass the reuse gate. REFERENCE_ONLY or DENIED blocks attachment; PREVIOUS_CUSTOM_WORK and OWNER_REVIEW_REQUIRED remain review-required instead of becoming reusable automatically.

The owning rights authority supplies requiredConsentPurposes and current consent decisions. An explicit empty list means that authority requires no additional purpose-specific consent for that reuse; missing requirements are not treated as an empty list. Required purposes use the existing latest-decision/revocation rules. CUSTOM_SHOP_GALLERY publication consent alone never grants editor reuse rights. No legal text or new privacy policy was invented.

## J. Master/version/derivative lineage

Lineage distinguishes PRODUCTION_MASTER, METHOD_DERIVATIVE, and PRESENTATION_ASSET with ACTIVE/SUPERSEDED lifecycle and evidence hooks. A method derivative must identify its derivative and source master/version. A master role cannot silently carry a derivative identity. Presentation assets are not production-selectable. Superseded identities remain representable for historical references but fail current selection; validation never substitutes a newer master/version.

## K. Compatibility/qualification contract

Qualification binds the exact asset/master/version identity and canonical product tuple. States: QUALIFIED, INCOMPATIBLE, REVIEW_REQUIRED, UNKNOWN, SUPERSEDED. Product, variant, production configuration, method, surface, and national edition mismatches block eligibility. Missing surface or evidence remains unresolved. No ALL_PRODUCTS/presentation shortcut or production-rules engine.

## L. Editor-reference eligibility behavior

evaluateEditorAssetReference consumes context, requested reference, and separate authoritative lineage/rights/qualification inputs. It returns ELIGIBLE, INELIGIBLE, or REVIEW_REQUIRED, an eligible flag, and ordered reason codes. Qualified exact coverage with permitted rights and required consent/evidence passes. Missing/denied rights, incompatibility, supersession, and identity/context mismatch cannot pass. UNKNOWN or review-required never becomes eligible.

The function is observational: no editor-state mutation, asset replacement, edition/method/product changes, movement, resizing, derivative selection, or automatic resolution. Cross-tenant inputs return only TENANT_MISMATCH before other assessment details are evaluated.

## M. Structured reason codes

Typed reason vocabulary covers identity/tenant/commerce-boundary failures; absent or mismatched lineage; presentation-only or superseded masters; missing, denied, mis-scoped, or review-required rights; missing/revoked consent; absent, incompatible, unknown, review-required, or superseded qualification; missing evidence; and product/method/surface/configuration/variant/national-edition mismatch. Reason ordering is deterministic and duplicates are removed. Any blocking reason makes the result INELIGIBLE; otherwise unresolved reasons produce REVIEW_REQUIRED. The full exported union is in editor-assets.ts.

## N. Provenance hooks

Separate lineage, rights, and qualification inputs can carry evidenceReference, authorityReference, and recordedAt. Missing/invalid provenance cannot produce eligibility. These are caller-supplied authority hooks, not fabricated qualification records. An optional provider qualification ID alone supplies no evidence or provider execution.

## O. Tests added

22 focused deterministic tests cover qualified eligibility; denied/missing/reference-only/review rights; required consent, independent purposes and revocation; publication consent not granting reuse; exact product/method/surface/configuration/variant/edition compatibility; distinct Canadian/American masters; unknown/review/incompatible/superseded qualification; historical master/version retention; derivative/design/file distinction; presentation-only assets; provider references without evidence; missing lineage/qualification/surface/provenance; tenant isolation; commerce separation; stable reason ordering; and non-mutation of canonical editor context.

## P. Exact tests/checks/results

From the verified linked worktree:

- npx.cmd vitest run tests/unit/editor-assets.test.mjs tests/unit/editor-domain.test.mjs — PASS, 30/30: 22 new contract tests plus 8 existing editor-domain regressions.
- npx.cmd tsc --noEmit --incremental false — PASS.
- npx.cmd eslint lib/domain/editor-assets.ts tests/unit/editor-assets.test.mjs — PASS.
- git diff --check, with target-worktree safe.directory configured per invocation — PASS.
- Additional trailing-whitespace check of the new untracked module, test, and report — PASS.
- SHA-256 baseline comparison — all 36 preexisting dirty/untracked files byte-identical.

No unrelated suites, PostgreSQL/browser/rendering/provider tests, Prisma generation/validation, schema work, or migrations were run.

## Q. Failures/remediation

No implementation, test, TypeScript, or ESLint failures. Existing LF/CRLF Git notices were informational. Protected linked-worktree writes/tests used the established authorized execution route.

## R. Protected dirty-work preservation

All 36 starting files remain byte-identical. No reset, clean, stash, restore, checkout, switch, commit, merge, rebase, deployment, or unrelated deletion/modification. All three new files remain uncommitted.

## S. Scope confirmation

No schema/database/migration work, ingestion, upload execution, image processing, storage-provider integration, Gallery UI, viewer, renderer, rules engine, preflight, proof/approval, checkout, Commerce, or provider work occurred. No later Asset/Gallery or editor phase started.

## T. Remaining Asset/Gallery pipeline work

Durable asset/lineage/rights/qualification persistence, ingestion and validation execution, derivative production, and Gallery presentation remain later work. This contract PASS does not establish asset availability, publication readiness, production qualification of any real asset, or end-to-end B1 completion.

## U. Exact next dependency

A separately authorized Asset/Gallery persistence/service-boundary slice consuming the scoped lineage, rights, qualification, and eligibility contracts. Its exact implementation scope remains for owner authorization; this shift did not open database or ingestion work.

## V. Owner intervention required

None to close this contract foundation. Separate authorization is required before beginning the next slice. Rights-policy requirements and real qualification evidence must come from their owning authorities when actual assets are introduced.

## W. Final branch/HEAD/status

Branch: codex/pre-v1f-canonical-convergence
HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927
Intentionally dirty and uncommitted; preexisting entries retained. Exact final short status follows.

```text
## codex/pre-v1f-canonical-convergence
 M app/store/challenge-coins/page.tsx
 M app/store/collections/[slug]/page.tsx
 M app/store/collections/page.tsx
 M app/store/fafo-cares/page.tsx
 M app/store/morale-patches/page.tsx
 M app/store/page.tsx
 M app/store/products/[slug]/page.tsx
 M lib/catalog/fafo-storefront-catalog.ts
 M lib/catalog/index.ts
 M lib/catalog/port.ts
 M lib/store/build.ts
 M package.json
 M prisma/schema.prisma
 M tests/unit/store-build.test.mjs
?? app/store/_components/StorefrontHQNavigation.tsx
?? docs/readiness/
?? lib/domain/editor-assets.ts
?? lib/domain/editor.ts
?? lib/editor/
?? lib/navigation/storefront-hq.ts
?? prisma/migrations/20260907000000_editor_phase_1b1_persistence/
?? prisma/migrations/20260907010000_editor_phase_1b2a_save_replay/
?? public/images/
?? tests/unit/editor-assets.test.mjs
?? tests/unit/editor-autosave.postgres.integration.test.mjs
?? tests/unit/editor-autosave.test.mjs
?? tests/unit/editor-domain.test.mjs
?? tests/unit/editor-persistence.postgres.integration.test.mjs
?? vitest.editor-postgres.config.ts
```
