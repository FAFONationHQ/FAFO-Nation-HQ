import assert from "node:assert/strict";
import { test } from "vitest";
import { ProductBoundCustomerPresentationOrchestrationService } from "../../lib/gallery/customer-presentation-orchestration.ts";
import { galleryQualificationCoverageKey } from "../../lib/gallery/repository.ts";
import {
  f10CustomerPresentationEvidence,
  f10CustomerPresentationNegativeEvidence,
} from "../fixtures/f10-customer-presentation-evidence.mjs";

const { access, identity, product, evidence } = f10CustomerPresentationEvidence;
const consent = f10CustomerPresentationEvidence.rights.consent;
const rights = (purpose = "CUSTOMER_PRESENTATION", decision = "ALLOW", decisions = consent) => ({ ...structuredClone(f10CustomerPresentationEvidence.rights), purpose, usageDecision: decision, consent: decisions });
const qualification = (status = "QUALIFIED", overrides = {}) => ({ ...structuredClone(f10CustomerPresentationEvidence.qualification), status, ...overrides });
const presentation = (state = "READY", overrides = {}) => ({ tenantId: access.tenantId, presentationId: "presentation-a", mediaId: "media-a", masterId: "master-a", masterVersion: 3, assetId: "asset-a", state, version: 2, title: "Customer title", accessibilityKind: "INFORMATIVE", altText: "A product-bound presentation.", role: "PRIMARY", displayOrder: 0, locale: "en-CA", createdAt: evidence.recordedAt, updatedAt: evidence.recordedAt, ...overrides });
const lineage = () => structuredClone(f10CustomerPresentationEvidence.lineage);
const eligibilityDecision = () => structuredClone(f10CustomerPresentationEvidence.eligibility.decision);
const publicationResult = (state, provenance = evidence) => state === "NOT_PUBLISHED"
  ? { established: false, state, history: [] }
  : {
      established: true,
      state,
      authority: { tenantId: access.tenantId, authorityId: "publication-a", masterId: "master-a", masterVersion: 3, assetId: "asset-a", state, version: 1 },
      history: [{ tenantId: access.tenantId, eventId: "publication-event-a", authorityId: "publication-a", masterId: "master-a", masterVersion: 3, assetId: "asset-a", operationId: "publication-operation-a", requestFingerprint: "fingerprint-a", subjectId: "operator-a", action: state === "PUBLISHED" ? "PUBLISH" : "WITHDRAW", resultingState: state, resultingVersion: 1, provenance, createdAt: evidence.recordedAt }],
    };
const expectedSuccessfulDependencyCalls = ["lineage", "rights:CUSTOMER_PRESENTATION", "qualification", "eligibility:CUSTOMER_PRESENTATION", "publication", "presentation:asset-a:master-a:3", "lineage"];

function harness(options = {}) {
  const calls = [];
  const qualificationValue = options.qualification === undefined ? qualification() : options.qualification;
  const rightsValue = options.rights === undefined ? rights() : options.rights;
  const lineageValue = options.lineage ?? lineage();
  const dependencies = {
    gallery: {
      async getAssetLineage(given) { calls.push("lineage"); return options.lineageFailure ?? (given.tenantId === access.tenantId ? { ok: true, value: lineageValue } : { ok: false, code: "NOT_FOUND" }); },
      async listRightsAssessments(_a, _id, purpose) { calls.push(`rights:${purpose}`); return { ok: true, value: rightsValue ? [{ assessmentId: "rights-a", value: rightsValue }] : [] }; },
      async listQualifications() { calls.push("qualification"); return { ok: true, value: qualificationValue ? [{ qualificationId: "qualification-a", coverageKey: options.coverageKey ?? galleryQualificationCoverageKey(qualificationValue.identity, qualificationValue.product), value: qualificationValue }] : [] }; },
    },
    eligibility: { async evaluateForPurpose(_a, request) { calls.push(`eligibility:${request.purpose}`); const decision = options.eligibility ?? eligibilityDecision(); return { ok: true, value: { ...structuredClone(f10CustomerPresentationEvidence.eligibility), purpose: request.purpose, identity: lineageValue.asset.identity, product, decision } }; } },
    publication: { async read() { calls.push("publication"); if (Object.hasOwn(options, "publicationView")) return { ok: true, value: options.publicationView }; const state = options.publication ?? "PUBLISHED"; return { ok: true, value: state === "PUBLISHED" && options.publicationEvidence === undefined ? structuredClone(f10CustomerPresentationEvidence.publication) : publicationResult(state, options.publicationEvidence) }; } },
    presentations: { async readByExactLineage(_a, exact) { calls.push(`presentation:${exact.assetId}:${exact.masterId}:${exact.masterVersion}`); if (options.presentation === null) return { ok: false, code: "NOT_FOUND" }; const record = options.presentation ?? structuredClone(f10CustomerPresentationEvidence.presentation.presentation); const base = structuredClone(f10CustomerPresentationEvidence.presentation); const action = record.state === "READY" ? "MARK_READY" : record.state === "RETIRED" ? "RETIRE" : "ESTABLISH"; return { ok: true, value: { presentation: record, history: [{ ...base.history[0], action, resultingState: record.state, resultingVersion: record.version, metadataSnapshot: { ...base.history[0].metadataSnapshot, title: record.title, accessibilityKind: record.accessibilityKind, altText: record.altText, role: record.role, displayOrder: record.displayOrder, locale: record.locale } }] } }; } },
  };
  return { service: new ProductBoundCustomerPresentationOrchestrationService(dependencies), calls };
}

test("product-bound orchestration returns the existing deterministic customer-safe projection", async () => {
  const h = harness(); const input = { access, assetId: identity.assetId, product }; const before = structuredClone(input);
  const first = await h.service.project(input); const second = await h.service.project(input);
  assert.equal(first.ok, true); assert.deepEqual(first, second); assert.deepEqual(input, before);
  assert.deepEqual(Object.keys(first.value).sort(), ["accessibilityKind","altText","displayOrder","lineage","locale","mediaId","presentationId","presentationVersion","role","title"]);
  assert.deepEqual(h.calls.slice(0, 7), expectedSuccessfulDependencyCalls);
});

test("F10 evidence-bearing orchestration preserves exact source evidence behind a customer-safe projection", async () => {
  const result = await harness().service.projectWithEvidence({ access, assetId: identity.assetId, product });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.evidence.lineage, f10CustomerPresentationEvidence.lineage);
  assert.deepEqual(result.value.evidence.rights.value, f10CustomerPresentationEvidence.rights);
  assert.deepEqual(result.value.evidence.qualification.value, f10CustomerPresentationEvidence.qualification);
  assert.deepEqual(result.value.evidence.eligibility, f10CustomerPresentationEvidence.eligibility);
  assert.deepEqual(result.value.evidence.publication, f10CustomerPresentationEvidence.publication);
  assert.deepEqual(result.value.evidence.presentation.history, f10CustomerPresentationEvidence.presentation.history);
  assert.doesNotMatch(JSON.stringify(result.value.presentation), /evidence|consent|authorityReference|history|storageReference/);
});

test("F10 evidence reconciliation rejects prepared missing mismatched stale conflicting and cross-tenant evidence", async () => {
  const negatives = f10CustomerPresentationNegativeEvidence;
  const cases = [
    [harness({ presentation: null }), "PRESENTATION_NOT_READY"],
    [harness({ lineage: negatives.mismatched.lineage }), "NOT_FOUND"],
    [harness({ qualification: negatives.stale.qualification }), "NOT_PRESENTABLE"],
    [harness({ publicationView: negatives.conflicting.publication }), "NOT_PUBLISHED"],
    [harness({ lineage: negatives.crossTenant.lineage }), "NOT_FOUND"],
  ];
  for (const [fixture, code] of cases) {
    assert.deepEqual(await fixture.service.projectWithEvidence({ access, assetId: identity.assetId, product }), { ok: false, code });
  }
});

test("qualification is internally mandatory and every non-qualified or mismatched case blocks", async () => {
  for (const value of [null, qualification("INCOMPATIBLE"), qualification("REVIEW_REQUIRED"), qualification("UNKNOWN"), qualification("SUPERSEDED"), qualification("QUALIFIED", { identity: { ...identity, assetId: "other" } })]) {
    const result = await harness({ qualification: value }).service.project({ access, assetId: identity.assetId, product, qualificationRequired: false, tenantId: "foreign" });
    assert.deepEqual(result, { ok: false, code: "QUALIFICATION_BLOCKED" });
  }
  const mismatch = harness({ coverageKey: "unrelated-coverage" });
  assert.deepEqual(await mismatch.service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "QUALIFICATION_BLOCKED" });
});

test("rights, consent, and eligibility purposes remain isolated and fail closed", async () => {
  for (const blockedRights of [null, rights("EDITOR_REUSE"), rights("CUSTOMER_PRESENTATION", "DENY"), rights("CUSTOMER_PRESENTATION", "REQUIRE_REVIEW"), rights("CUSTOMER_PRESENTATION", "ALLOW", [])]) {
    assert.deepEqual(await harness({ rights: blockedRights }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "RIGHTS_BLOCKED" });
  }
  for (const decision of [{ status: "INELIGIBLE", eligible: false, reasons: [] }, { status: "REVIEW_REQUIRED", eligible: false, reasons: [] }]) {
    assert.deepEqual(await harness({ eligibility: decision }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "NOT_ELIGIBLE" });
  }
});

test("publication, presentation lifecycle, and accessibility stay independent projection gates", async () => {
  assert.deepEqual(await harness({ publication: "NOT_PUBLISHED" }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "NOT_PUBLISHED" });
  assert.deepEqual(await harness({ publication: "WITHDRAWN" }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "NOT_PUBLISHED" });
  assert.deepEqual(await harness({ presentation: null }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "PRESENTATION_NOT_READY" });
  assert.deepEqual(await harness({ presentation: presentation("DRAFT") }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "PRESENTATION_NOT_READY" });
  assert.deepEqual(await harness({ presentation: presentation("RETIRED") }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "PRESENTATION_RETIRED" });
  assert.deepEqual(await harness({ presentation: presentation("READY", { altText: " " }) }).service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "ACCESSIBILITY_INVALID" });
});

test("historical Publication provenance must govern the current aggregate before presentation", async () => {
  const malformed = { ...evidence, authorityReference: 123 };
  const h = harness({ publicationEvidence: malformed });
  assert.deepEqual(
    await h.service.project({ access, assetId: identity.assetId, product }),
    { ok: false, code: "NOT_PUBLISHED" },
  );
  assert.deepEqual(h.calls, ["lineage", "rights:CUSTOMER_PRESENTATION", "qualification", "eligibility:CUSTOMER_PRESENTATION", "publication"]);
  assert.deepEqual(malformed, { ...evidence, authorityReference: 123 });
});

test("lineage-first failures preserve authorization and foreign-tenant concealment", async () => {
  const forbidden = harness({ lineageFailure: { ok: false, code: "FORBIDDEN" } }); assert.deepEqual(await forbidden.service.project({ access, assetId: identity.assetId, product }), { ok: false, code: "FORBIDDEN" }); assert.deepEqual(forbidden.calls, ["lineage"]);
  const foreign = harness(); assert.deepEqual(await foreign.service.project({ access: { ...access, tenantId: "tenant-b" }, assetId: identity.assetId, product }), { ok: false, code: "NOT_FOUND" }); assert.deepEqual(foreign.calls, ["lineage"]);
});

test("product context is required and the neutral service exposes no generic, FAFO, or provider mode", async () => {
  const h = harness(); assert.deepEqual(await h.service.project({ access, assetId: identity.assetId }), { ok: false, code: "INVALID_STATE" });
  const source = ProductBoundCustomerPresentationOrchestrationService.toString(); assert.doesNotMatch(source, /FAFO|Printify|Printful|Zazzle|Canva|Stripe|PayPal|GENERIC|NON_PRODUCT/);
});
