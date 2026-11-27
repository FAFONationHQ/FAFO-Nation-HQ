# MERCH CENTER / CUSTOM EDITING — PHASE 1B-2B IMPLEMENTATION REPORT

Date: 2026-09-07

## A. Result

PHASE 1B-2B — PASS.
READY FOR ASSET / GALLERY PIPELINE.

Autosave, operation lifecycle, pending preservation, degraded/retry behavior, reconnect, and conflict preservation are implemented and validated. This is the authorized transport-neutral layer; no UI/API/browser adapter is implied.

## B. Verified starting checkpoint

Repository: D:/Devlopment/Iron Maple/Repositories/FAFO-Nation-HQ-storefront-v1
Branch: codex/pre-v1f-canonical-convergence
HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927

Verified worktree topology, target root/HEAD, branch, and dirty status before editing. Phase 1B-2A contracts, implementation, and AAR were present. Recorded SHA-256 hashes of all 30 existing dirty/untracked files. Starting status contained 14 tracked modifications and 11 untracked entries, including directories. Phase 1A/1B-1/1B-2A remain the accepted starting authority.

## C. Files created

- lib/editor/save-gateway.ts
- lib/editor/pending-draft-store.ts
- lib/editor/autosave-coordinator.ts
- tests/unit/editor-autosave.test.mjs
- tests/unit/editor-autosave.postgres.integration.test.mjs
- docs/readiness/editor-phase-1b2b.md (this report)

## D. Files modified

None of the files existing at the starting checkpoint. All changes are new files. No package, configuration, domain, repository, schema, or migration changes.

## E. Reused Phase 1B-2A contracts

Reuses EditorSaveInput, EditorSaveResult, EditorRepositoryAccess, and the repository get/saveRevision boundary. The exact operationId, expectedVersion, timestamp, actor, nextState, canonical state, and existing fingerprint survive retries. Reuses domain validation, immutable canonical state, deterministic revisions, and lifecycle transitions. No competing server authority or fingerprint algorithm.

## F. Save gateway architecture

EditorSaveGateway exposes save and current operations. RepositoryEditorSaveGateway wraps the existing repository interface with an injected current-access resolver; neither it nor the coordinator depends on Prisma. Every invocation resolves fresh access, checks tenant/actor/resource owner scope, and relies on existing repository authorization. Unclassified save exceptions are conservatively RESPONSE_UNCERTAIN. An external transport can distinguish NOT_SUBMITTED and TRANSIENT_FAILURE explicitly.

## G. Autosave state machine

Explicit statuses: CLEAN, DIRTY, DEBOUNCING, SAVING, RECONCILING, RETRYABLE_FAILURE, DEGRADED, RETRY_EXHAUSTED, CONFLICT, PERMANENT_FAILURE. The separate hasLocalWork, serverAcknowledged, acknowledgedVersion, and preservation fields distinguish local retention from server acknowledgement.

Injected scheduler controls time and cancellation. Defaults: 300 ms debounce, 2000 ms maximum wait, three total attempts per operation, retry delays 500/1500 ms. Policies are configurable and validated. Rapid edits replace only the latest snapshot; maximum wait prevents debounce starvation. Unchanged content does not submit a save. One active network operation per coordinator; newer edits remain separate. The initial acknowledgedBuild must come from an authoritative server read/save, not a local unsaved draft.

## H. Operation-ID lifecycle

An operation ID is assigned when a canonical snapshot becomes a save request. The request is deeply immutable and preserved before submission. Timeout/uncertainty, retry, and recreation retain the same operation ID and exact input. Attempts are persisted and remain bounded across recreation. Newer edits never mutate the unresolved request. Confirmed/replayed success advances the base exactly once, clears only that operation, and retains newer work for a new operation against the acknowledged version. Conflicts and exhausted budgets cannot be bypassed by reconnect or flush.

## I. Pending-draft architecture

PendingDraftStore is a synchronous atomic replacement port, with a deterministic InMemoryPendingDraftStore reference adapter. Each scope retains at most one unresolved request and one latest snapshot. Full scope includes tenant, build, resource owner, and acting identity. The record contains no credentials, authorization grants/tokens, provider secrets, or Commerce execution state. Strict field allowlists reject unexpected fields; approved domain validation and fingerprinting validate canonical snapshots. Optional undefined fields are normalized before request fingerprinting so JSON round trips preserve request identity.

Generation-based compare-and-set prevents stale instances from overwriting or clearing newer local records. The reference adapter defaults to 32 scopes and 1,000,000 UTF-8 bytes per scope; overflow fails explicitly without evicting work. Storage failures retain the coordinator's in-memory work, expose MEMORY_ONLY, and block submission. Invalid/foreign rehydration fails closed without replacing the stored record.

The memory adapter survives coordinator recreation while the store remains alive. It does not promise persistence across operating-system process exit. A later persistent adapter can implement the port; serialized round-trip/recreation behavior is tested. This follows the authorization's preference for a storage port and deterministic memory implementation.

## J. Degraded-network/retry behavior

NOT_SUBMITTED, RESPONSE_UNCERTAIN, and TRANSIENT_FAILURE remain distinct retryable results. All preserve the exact unresolved operation; bounded retry uses the same ID. Exhaustion cancels scheduling and retains work. FORBIDDEN stops automatic persistence until an explicit reconnect resolves current authorization. INVALID_STATE, NOT_FOUND, and malformed acknowledgements remain permanent failures. Local storage, debounce, submission, reconnect, and retry scheduling never establish server acknowledgement.

## K. Reconnect behavior

Restored work does not auto-submit. Explicit reconnect re-establishes current access through the gateway. An unresolved request is retried first with its original ID. Replay advances to that operation's original version, retaining newer edits. Their next CAS save detects any independent server advancement and preserves a stale conflict instead of rebasing. Replay acknowledges its historical revision; it is not a claim that no later server revision exists.

Pending-only reconnect reads the authorized current build before submitting. A version difference immediately preserves a conflict without sending a save. Transient reconciliation-read failure remains degraded and does not enter an automatic read loop. Reconnect arriving during a save waits for that request to settle, then reconciles/retries serially.

preserve() is the neutral before-navigation local-storage hook. shutdown() cancels timers, preserves work, and fences late responses from old instances. Its local-preservation result is distinct from server acknowledgement; network flush is best effort. No browser unload wiring or durable-browser-storage promise was added.

## L. Conflict-preservation behavior

Conflict state retains scope, category, exact latest local snapshot/fingerprint, original unresolved request, operation ID if assigned, expected version, actual version when supplied, and STORED/MEMORY_ONLY preservation status. Safe future actions are RETAIN_LOCAL_WORK, LOAD_CURRENT_SERVER_BUILD, and BEGIN_EXPLICIT_RESOLUTION. These are presentation-neutral contracts, not implemented customer workflows. Conflicts never report serverAcknowledged and cannot silently merge, overwrite, or manufacture a replacement operation ID. Foreign-resource error details are rejected rather than exposed as local conflicts.

## M. Security/authorization behavior

Rehydrated pending data provides no authorization. RepositoryEditorSaveGateway obtains current access for every save, replay, and reconciliation read and enforces tenant/actor/owner scope before returning resource data. Existing repository permissions remain authoritative. Tests exercise revoked/restored operator permission across recreation, tenant/actor/owner mismatch, scoped local lookup, malicious record fields, foreign failure details, and malformed success. No secrets are stored in pending records.

## N. Tests added

29 deterministic tests cover normal/unchanged/debounced/max-wait saves; bounded in-flight/pending state; edits and reversals during save; immutable request/ID lifecycle; all retryable failure classes; exhaustion across recreation; permanent failures; replay with newer edits; offline server advancement; stale/idempotency conflict retention across restart; transient reconciliation; shutdown/late-response fencing; concurrent local writers; storage failures/capacity; strict scope/field validation; serialized pending records; operator reauthorization; invalid acknowledgements; and reconnect during an active request.

One focused PostgreSQL bridge test verifies real commit-response loss, fresh Prisma client/coordinator recreation, replay of the identical request, preservation of B behind A, new operation/version for B, exact durable row counts, and pending cleanup. It is explicitly opt-in and verifies database/user identity before writes and after client recreation; fixture cleanup is tenant-scoped and identity-gated.

## O. Exact tests/checks and results

All commands ran from the verified linked worktree.

- npx.cmd vitest run tests/unit/editor-autosave.test.mjs tests/unit/editor-domain.test.mjs tests/unit/store-build.test.mjs — PASS, 40/40 across three files: 29 new and 11 existing Phase 1A/store-build regressions.
- With EDITOR_AUTOSAVE_POSTGRES=1: npx.cmd vitest run tests/unit/editor-autosave.postgres.integration.test.mjs — PASS, 1/1. Verified fafo_foundation_commerce_v1d_test on localhost as fafo_v1d_test. No existing PostgreSQL race suite was repeated.
- npx.cmd tsc --noEmit --incremental false — PASS.
- npx.cmd eslint lib/editor/autosave-coordinator.ts lib/editor/pending-draft-store.ts lib/editor/save-gateway.ts tests/unit/editor-autosave.test.mjs — PASS.
- npx.cmd eslint tests/unit/editor-autosave.postgres.integration.test.mjs — PASS.
- git diff --check, with target-worktree safe.directory configured per invocation — PASS.
- Additional trailing-space checks on new untracked modules/tests/report — PASS.
- SHA-256 comparison — all 30 starting dirty files remain byte-identical.

Existing Phase 1B-1/1B-2A persistence code and its 17-test suite are unchanged. Their accepted PostgreSQL checkpoint remains intact; the focused new bridge exercises the newly introduced repository-consumer boundary. Prisma validation/generation and migrations were not run because no Prisma surfaces changed. No production/provider calls.

## P. Failures encountered and remediation

No test failures. An edit-helper script initially contained a JavaScript syntax error; parsing failed before any write. Corrected the helper and applied the intended changes to new files only. Review added coverage for serialization, storage-failure conflict details, foreign-resource error handling, and reconnect during an active save; all passed. Protected-worktree writes/tests used the authorized elevated execution route. Existing Git LF/CRLF notices were informational.

## Q. Dirty-worktree preservation

All 30 protected starting files remain byte-identical, including the Phase 1B-2A AAR, repository code, domain code, schema/migrations, existing tests/config, storefront/catalog/UI, Commerce, and provider work. No reset, clean, stash, restore, checkout, branch switch, commit, merge, rebase, or deployment occurred.

## R. Remaining Phase 1B-2B work

None within the authorized transport-neutral scope. Browser persistence/unload adapters, transport/API wiring, and presentation are not implied by this PASS and were not created.

## S. Later phases

NOT STARTED. No asset/upload/gallery pipeline, visual editor/conflict UI, Guided Resolution, renderer, simulation/preflight, proof, approval, provider submission, checkout, or Commerce changes.

## T. Final branch/HEAD/status

Branch: codex/pre-v1f-canonical-convergence
HEAD: e286eba14d7d515a48dc4bd2845feefd8183c927
Intentionally uncommitted. All starting dirty entries remain, with the new modules/tests/report untracked. Exact short status follows at the end of this report.

## U. Owner intervention required

None for Phase 1B-2B. A separate authorization is required to begin the next dependency. Reference-adapter limits and process-lifetime behavior are explicit above; there is no claim of deployed browser functionality.

## V. Exact next dependency

Asset / Gallery Pipeline, under separate owner authorization. Start from the unchanged canonical editor/repository and the validated transport-neutral coordinator, gateway, pending-store, and conflict contracts. Preserve stable unresolved operation IDs and explicit acknowledgement semantics during later integration. Do not treat this readiness report as authorization to begin uploads, galleries, rendering, proof/approval, provider execution, or checkout.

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
?? lib/domain/editor.ts
?? lib/editor/
?? lib/navigation/storefront-hq.ts
?? prisma/migrations/20260907000000_editor_phase_1b1_persistence/
?? prisma/migrations/20260907010000_editor_phase_1b2a_save_replay/
?? public/images/
?? tests/unit/editor-autosave.postgres.integration.test.mjs
?? tests/unit/editor-autosave.test.mjs
?? tests/unit/editor-domain.test.mjs
?? tests/unit/editor-persistence.postgres.integration.test.mjs
?? vitest.editor-postgres.config.ts
```
