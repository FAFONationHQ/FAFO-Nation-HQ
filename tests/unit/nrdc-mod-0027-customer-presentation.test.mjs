import assert from "node:assert/strict";
import { test } from "vitest";
import { projectCustomerPresentation } from "../../lib/gallery/customer-presentation-projection.ts";
import { GalleryEligibilityService } from "../../lib/gallery/eligibility-service.ts";
import { canonicalModuleId } from "../../lib/foundation/modules.ts";
import { controlPlaneCanonicalRegistry } from "../../lib/foundation/fafo-composition.ts";

const identity = { designId: "design-a", nationalEditionId: "edition-ca", productionMasterId: "master-a", productionMasterVersion: "master-a-v1", assetId: "asset-a" };
const consent = [{ purpose: "CUSTOM_SHOP_GALLERY", status: "GRANTED", decidedAt: "2026-09-13T12:00:00.000Z", policyVersion: "policy-v1" }];
const rights = (purpose = "CUSTOMER_PRESENTATION", usageDecision = "ALLOW", decisions = consent) => ({ contractVersion: "NRDC-RIGHTS-1", tenantId: "tenant-a", identity, purpose, usageDecision, restrictionCodes: [], requiredConsentPurposes: ["CUSTOM_SHOP_GALLERY"], consent: decisions, provenance: { evidenceReference: "rights-evidence", authorityReference: "human-rights-authority", recordedAt: "2026-09-13T12:00:00.000Z" }, decisionReasons: [], decisionAuthorityReference: "human-rights-authority", decisionVersion: 1 });
const presentation = (state = "READY", accessibilityKind = "INFORMATIVE") => ({ tenantId: "tenant-a", presentationId: "presentation-a", mediaId: "media-a", masterId: "master-a", masterVersion: 1, assetId: "asset-a", state, version: 3, title: "Human-curated title", shortLabel: "Curated", caption: "Customer-safe caption", accessibilityKind, ...(accessibilityKind === "INFORMATIVE" ? { altText: "An embroidered patch on a neutral background." } : {}), role: "PRIMARY", groupKey: "featured", displayOrder: 2, locale: "en-CA", createdAt: "2026-09-13T12:00:00.000Z", updatedAt: "2026-09-13T12:01:00.000Z" });
const valid = () => ({ tenantId: "tenant-a", identity, lineage: { tenantId: "tenant-a", identity, masterVersion: 1 }, rights: rights(), qualificationRequired: true, qualification: { tenantId: "tenant-a", identity, product: { catalogProductId: "product-a", productionConfigurationId: "config-a", productionMethodId: "method-a" }, status: "QUALIFIED", provenance: { evidenceReference: "qualification-evidence", authorityReference: "human-qualification-authority", recordedAt: "2026-09-13T12:00:00.000Z" } }, eligibility: { tenantId: "tenant-a", purpose: "CUSTOMER_PRESENTATION", identity, status: "ELIGIBLE", eligible: true }, publication: { tenantId: "tenant-a", masterId: "master-a", masterVersion: 1, assetId: "asset-a", state: "PUBLISHED" }, presentation: presentation() });

test("exact complete authority returns only deterministic customer-safe projection", () => {
  const input = valid(); const before = structuredClone(input); const first = projectCustomerPresentation(input); const second = projectCustomerPresentation(input);
  assert.equal(first.ok, true); assert.deepEqual(first, second); assert.deepEqual(input, before);
  assert.deepEqual(Object.keys(first.value).sort(), ["accessibilityKind","altText","caption","displayOrder","groupKey","lineage","locale","mediaId","presentationId","presentationVersion","role","shortLabel","title"]);
  const serialized = JSON.stringify(first.value); assert.doesNotMatch(serialized, /storage|evidence|fingerprint|consent|authorityReference|createdAt|updatedAt/);
});

test("rights purpose, decision, evidence, and consent fail closed", () => {
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: undefined }), { ok: false, code: "RIGHTS_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: rights("CUSTOMER_PRESENTATION", "DENY") }), { ok: false, code: "RIGHTS_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: rights("CUSTOMER_PRESENTATION", "REQUIRE_REVIEW") }), { ok: false, code: "RIGHTS_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: rights("EDITOR_REUSE") }), { ok: false, code: "RIGHTS_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: rights("CUSTOMER_PRESENTATION", "ALLOW", []) }), { ok: false, code: "RIGHTS_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), rights: rights("CUSTOMER_PRESENTATION", "ALLOW", [{ ...consent[0], status: "REVOKED" }]) }), { ok: false, code: "RIGHTS_BLOCKED" });
});

test("qualification, eligibility, and publication remain independent fail-closed gates", () => {
  assert.deepEqual(projectCustomerPresentation({ ...valid(), qualification: undefined }), { ok: false, code: "QUALIFICATION_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), qualification: { ...valid().qualification, status: "UNKNOWN" } }), { ok: false, code: "QUALIFICATION_BLOCKED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), eligibility: { ...valid().eligibility, status: "INELIGIBLE", eligible: false } }), { ok: false, code: "NOT_ELIGIBLE" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), eligibility: { ...valid().eligibility, purpose: "EDITOR_REUSE" } }), { ok: false, code: "NOT_ELIGIBLE" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), publication: { ...valid().publication, state: "NOT_PUBLISHED" } }), { ok: false, code: "NOT_PUBLISHED" });
});

test("missing, DRAFT, RETIRED, lineage-invalid, and accessibility-invalid presentation blocks", () => {
  assert.deepEqual(projectCustomerPresentation({ ...valid(), presentation: undefined }), { ok: false, code: "PRESENTATION_NOT_READY" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), presentation: presentation("DRAFT") }), { ok: false, code: "PRESENTATION_NOT_READY" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), presentation: presentation("RETIRED") }), { ok: false, code: "PRESENTATION_RETIRED" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), presentation: { ...presentation(), assetId: "asset-b" } }), { ok: false, code: "NOT_PRESENTABLE" });
  assert.deepEqual(projectCustomerPresentation({ ...valid(), presentation: { ...presentation(), altText: " " } }), { ok: false, code: "ACCESSIBILITY_INVALID" });
  assert.equal(projectCustomerPresentation({ ...valid(), presentation: presentation("READY", "DECORATIVE") }).ok, true);
});

test("tenant mismatch is concealed before any private authority detail", () => {
  for (const key of ["lineage", "rights", "qualification", "eligibility", "publication", "presentation"]) {
    assert.deepEqual(projectCustomerPresentation({ ...valid(), [key]: { ...valid()[key], tenantId: "tenant-b" } }), { ok: false, code: "NOT_FOUND" });
  }
});

test("MOD-0025 retrieval, MOD-0026 publication, and MOD-0027 projection stay unique and distinct", () => {
  const projection = controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0027");
  assert.equal(canonicalModuleId(controlPlaneCanonicalRegistry, "customer-presentation"), "NRDC-MOD-0027");
  assert.deepEqual(projection.capabilities, ["gallery.customer-presentation"]); assert.equal(projection.owner.organization, "NRDC"); assert.equal(projection.implementation.type, "READ_MODEL");
  assert.deepEqual(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0025").capabilities, ["gallery.retrieval"]);
  assert.deepEqual(controlPlaneCanonicalRegistry.manifests.get("NRDC-MOD-0026").capabilities, ["gallery.publication"]);
  assert.equal([...controlPlaneCanonicalRegistry.manifests].filter(([id]) => id === "NRDC-MOD-0027").length, 1);
});
const eligibilityProduct = { catalogProductId: "product-a", nationalEditionId: "edition-ca", productionConfigurationId: "config-a", productionMethodId: "method-a", productionSurfaceId: "front" };
const eligibilityEvidence = { evidenceReference: "eligibility-evidence", authorityReference: "human-eligibility", recordedAt: "2026-09-13T12:00:00.000Z" };
const eligibilityQualification = { tenantId: "tenant-a", identity, product: eligibilityProduct, status: "QUALIFIED", provenance: eligibilityEvidence };
const eligibilityRights = (purpose) => ({ contractVersion: "NRDC-RIGHTS-1", tenantId: "tenant-a", identity, purpose, usageDecision: "ALLOW", restrictionCodes: [], requiredConsentPurposes: purpose === "CUSTOMER_PRESENTATION" ? ["CUSTOM_SHOP_GALLERY"] : [], consent: purpose === "CUSTOMER_PRESENTATION" ? consent : [], provenance: eligibilityEvidence, decisionReasons: [], decisionAuthorityReference: "human-eligibility", decisionVersion: 1 });
const eligibilityAccess = (tenantId = "tenant-a") => ({ tenantId, authorization: { subjectId: "operator-a", permissions: ["custom-shop.operate"] } });
function eligibilityRepository(records = { EDITOR_REUSE: eligibilityRights("EDITOR_REUSE"), CUSTOMER_PRESENTATION: eligibilityRights("CUSTOMER_PRESENTATION") }, role = "PRODUCTION_MASTER") {
  const calls = [];
  return { calls,
    async getAssetLineage(given) { calls.push(["lineage", given.tenantId]); return given.tenantId === "tenant-a" ? { ok: true, value: { design: { designId: "design-a" }, master: { masterId: "master-a", nationalEditionId: "edition-ca" }, version: { version: 1, versionRef: "master-a-v1", lifecycle: "ACTIVE" }, asset: { tenantId: "tenant-a", identity, role, provenance: eligibilityEvidence } } } : { ok: false, code: "FORBIDDEN" }; },
    async listRightsAssessments(_access, _assetId, purpose) { calls.push(["rights", purpose]); const value = records[purpose]; return { ok: true, value: value ? [{ assessmentId: `assessment-${purpose}`, value }] : [] }; },
    async listQualifications() { calls.push(["qualification"]); return { ok: true, value: [{ qualificationId: "qualification-a", coverageKey: [identity.designId,identity.nationalEditionId,identity.productionMasterId,identity.productionMasterVersion,"-",identity.assetId,eligibilityProduct.catalogProductId,"-",eligibilityProduct.nationalEditionId,eligibilityProduct.productionConfigurationId,eligibilityProduct.productionMethodId,eligibilityProduct.productionSurfaceId].join("|"), value: eligibilityQualification }] }; },
  };
}

test("MOD-0024 preserves editor compatibility and evaluates explicit customer purpose independently", async () => {
  const repo = eligibilityRepository(); const service = new GalleryEligibilityService(repo);
  const editor = await service.evaluate(eligibilityAccess(), { identity, product: eligibilityProduct }); assert.equal(editor.value.decision.eligible, true); assert.deepEqual(repo.calls.find((call) => call[0] === "rights"), ["rights", "EDITOR_REUSE"]);
  const customer = await service.evaluateForPurpose(eligibilityAccess(), { purpose: "CUSTOMER_PRESENTATION", identity, product: eligibilityProduct }); assert.equal(customer.value.decision.eligible, true); assert.equal(customer.value.purpose, "CUSTOMER_PRESENTATION"); assert.ok(repo.calls.some((call) => call[0] === "rights" && call[1] === "CUSTOMER_PRESENTATION"));
  const editorPresentation = await new GalleryEligibilityService(eligibilityRepository(undefined, "PRESENTATION_ASSET")).evaluate(eligibilityAccess(), { identity, product: eligibilityProduct }); assert.ok(editorPresentation.value.decision.reasons.includes("PRESENTATION_ONLY"));
  const customerPresentation = await new GalleryEligibilityService(eligibilityRepository(undefined, "PRESENTATION_ASSET")).evaluateForPurpose(eligibilityAccess(), { purpose: "CUSTOMER_PRESENTATION", identity, product: eligibilityProduct }); assert.equal(customerPresentation.value.decision.eligible, true);
});

test("MOD-0024 purpose isolation and unresolved customer authority fail closed", async () => {
  const customer = await new GalleryEligibilityService(eligibilityRepository({ EDITOR_REUSE: eligibilityRights("EDITOR_REUSE") })).evaluateForPurpose(eligibilityAccess(), { purpose: "CUSTOMER_PRESENTATION", identity, product: eligibilityProduct }); assert.equal(customer.value.decision.eligible, false); assert.ok(customer.value.decision.reasons.includes("RIGHTS_MISSING"));
  const editor = await new GalleryEligibilityService(eligibilityRepository({ CUSTOMER_PRESENTATION: eligibilityRights("CUSTOMER_PRESENTATION") })).evaluate(eligibilityAccess(), { identity, product: eligibilityProduct }); assert.equal(editor.value.decision.eligible, false); assert.ok(editor.value.decision.reasons.includes("RIGHTS_MISSING"));
});

test("MOD-0024 contains incompatible historical Rights provenance without rewriting audit evidence", async () => {
  const historical = eligibilityRights("CUSTOMER_PRESENTATION");
  historical.provenance = { ...historical.provenance, recordedAt: "2026-09-13T12:00:00" };
  const before = structuredClone(historical);
  const result = await new GalleryEligibilityService(eligibilityRepository({
    CUSTOMER_PRESENTATION: historical,
  })).evaluateForPurpose(eligibilityAccess(), {
    purpose: "CUSTOMER_PRESENTATION",
    identity,
    product: eligibilityProduct,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.decision.eligible, false);
  assert.equal(result.value.decision.status, "REVIEW_REQUIRED");
  assert.ok(result.value.decision.reasons.includes("RIGHTS_EVIDENCE_MISSING"));
  assert.deepEqual(result.value.evidence.rightsEvidence, historical.provenance);
  assert.deepEqual(historical, before);
});

test("MOD-0024 missing, invalid, and unknown explicit purposes fail before repository access", async () => {
  for (const purpose of [undefined, "", "UNKNOWN"]) { const repo = eligibilityRepository(); const result = await new GalleryEligibilityService(repo).evaluateForPurpose(eligibilityAccess(), { purpose, identity, product: eligibilityProduct }); assert.deepEqual(result, { ok: false, code: "INVALID_STATE" }); assert.equal(repo.calls.length, 0); }
});

test("MOD-0024 evaluation is deterministic, read-only, tenant-concealed, and owns no adjacent authority", async () => {
  const repo = eligibilityRepository(); const service = new GalleryEligibilityService(repo); const input = { purpose: "CUSTOMER_PRESENTATION", identity, product: eligibilityProduct }; const before = structuredClone(input); const first = await service.evaluateForPurpose(eligibilityAccess(), input); const second = await service.evaluateForPurpose(eligibilityAccess(), input); assert.deepEqual(first, second); assert.deepEqual(input, before);
  for (const key of ["rights", "consent", "qualification", "publication", "presentation"]) assert.equal(Object.hasOwn(first.value, key), false);
  assert.deepEqual(await service.evaluateForPurpose({ ...eligibilityAccess(), tenantId: "tenant-b" }, input), { ok: false, code: "FORBIDDEN" });
  const eligibilityModules = [...controlPlaneCanonicalRegistry.manifests.values()].filter(({ capabilities }) => capabilities.includes("gallery.eligibility")); assert.deepEqual(eligibilityModules.map(({ id }) => id), ["NRDC-MOD-0024"]); assert.doesNotMatch(JSON.stringify(eligibilityModules), /FAFO/);
});
