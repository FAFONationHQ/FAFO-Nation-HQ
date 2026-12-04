import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import {
  ArchitectureRequirementRegistryError,
  REQUIREMENT_LIFECYCLES,
  validateArchitectureRequirementRegistry,
} from "../../lib/foundation/architecture-requirements.ts";
import { customizationRequirementRegistry } from "../../lib/foundation/customization-requirements.ts";

const copy = () => structuredClone(customizationRequirementRegistry);
const rejects = (registry, code) => assert.throws(
  () => validateArchitectureRequirementRegistry(registry),
  (error) => error instanceof ArchitectureRequirementRegistryError && error.code === code,
);

test("the authoritative customization register contains contiguous unique IDs 0001 through 0033", () => {
  const ids = customizationRequirementRegistry.requirements.map(({ requirementId }) => requirementId);
  assert.equal(ids.length, 33);
  assert.equal(new Set(ids).size, 33);
  assert.deepEqual(ids, Array.from({ length: 33 }, (_, index) =>
    `NRDC-REQ-CUST-${(index + 1).toString().padStart(4, "0")}`));
});

test("MOD-0036 Member authority is explicit, owner-approved, and separated from downstream trust", () => {
  const requirement = customizationRequirementRegistry.requirements.at(-3);
  assert.equal(requirement.requirementId, "NRDC-REQ-CUST-0031");
  assert.equal(requirement.lifecycle, "ACTIVE");
  assert.equal(requirement.revisions[0].approvalReference, "owner-approved:nrdc-mod-0036-canonical-member-identity-authority");
  assert.match(requirement.revisions[0].normativeStatement, /User\.id is memberId/);
  assert.match(requirement.revisions[0].normativeStatement, /Tenant membership, roles, permissions, trusted context, and GalleryAccess remain separate authorities/);
});

test("MOD-0042 provider identity mapping is owner-approved and grants no downstream authority", () => {
  const requirement = customizationRequirementRegistry.requirements.at(-2);
  assert.equal(requirement.requirementId, "NRDC-REQ-CUST-0032");
  assert.equal(requirement.lifecycle, "ACTIVE");
  assert.equal(requirement.revisions[0].approvalReference, "owner-approved:nrdc-mod-0042-provider-neutral-authentication-identity-authority");
  assert.match(requirement.revisions[0].normativeStatement, /exact verified provider-local identity/);
  assert.match(requirement.revisions[0].normativeStatement, /prohibit silent reassignment/);
  assert.match(requirement.revisions[0].normativeStatement, /grant no Tenant, membership, role, permission, trusted-context, GalleryAccess/);
});

test("MOD-0043 TenantMembership authority is owner-approved and separated from downstream trust", () => {
  const requirement = customizationRequirementRegistry.requirements.find(
    ({ requirementId }) => requirementId === "NRDC-REQ-CUST-0033",
  );
  assert.ok(requirement);
  assert.equal(requirement.lifecycle, "ACTIVE");
  assert.equal(requirement.revisions[0].approvalReference, "owner-approved:nrdc-mod-0043-canonical-tenant-membership-authority");
  assert.match(requirement.revisions[0].normativeStatement, /exact canonical memberId and tenantId pair/);
  assert.match(requirement.revisions[0].normativeStatement, /roles, permissions, trusted context, GalleryAccess, and Editor authorization remain separate authorities/);
});
test("all active requirements carry owner authority, complete provenance, and bounded GM-001 references", () => {
  for (const requirement of customizationRequirementRegistry.requirements) {
    assert.equal(requirement.lifecycle, "ACTIVE");
    assert.equal(requirement.revisions.length, 1);
    const revision = requirement.revisions[0];
    assert.equal(revision.approvalAuthority, "OWNER");
    assert.ok(revision.approvalReference.length > 0);
    assert.ok(revision.architecturalProvenance.includes(7));
    assert.ok(revision.architecturalProvenance.some((pass) => pass < 7));
    assert.ok(revision.gm001ParentRefs.length > 0);
    assert.ok(revision.gm001ParentRefs.every((parent) => parent >= 1 && parent <= 55));
  }
});

test("canonical lifecycle vocabulary is exact", () => {
  assert.deepEqual(REQUIREMENT_LIFECYCLES, [
    "PROPOSED", "OWNER_APPROVED", "ACTIVE", "SUPERSEDED", "DEPRECATED",
  ]);
});

test("malformed, candidate, module, and Parent-substitute identities fail", () => {
  for (const requirementId of [
    "NRDC-REQ-CUST-1", "CUST-CAND-0001", "NRDC-MOD-0001", "NRDC-REQ-CUST-PARENT-0001", "",
  ]) {
    const registry = copy();
    registry.requirements[0].requirementId = requirementId;
    rejects(registry, "INVALID_REQUIREMENT_ID");
  }
});

test("duplicate requirement and active identities fail", () => {
  const registry = copy();
  registry.requirements.push(structuredClone(registry.requirements[0]));
  rejects(registry, "DUPLICATE_REQUIREMENT_ID");
});

test("invalid and duplicate GM-001 Parent references fail", () => {
  for (const parents of [[0], [56], [1, 1]]) {
    const registry = copy();
    registry.requirements[0].revisions[0].gm001ParentRefs = parents;
    rejects(registry, "INVALID_GM001_REFERENCE");
  }
});

test("missing, duplicate, and incomplete seven-pass provenance fail", () => {
  for (const [provenance, code] of [
    [[1, 1, 7], "INVALID_PROVENANCE"], [[1, 2], "INVALID_PROVENANCE"], [[7], "INVALID_PROVENANCE"],
  ]) {
    const registry = copy();
    registry.requirements[0].revisions[0].architecturalProvenance = provenance;
    rejects(registry, code);
  }
});

test("active authority requires an exact owner approval reference", () => {
  const missingAuthority = copy();
  missingAuthority.requirements[0].revisions[0].approvalAuthority = "SERVICE";
  rejects(missingAuthority, "INCOMPLETE_REVISION");
  const missingReference = copy();
  missingReference.requirements[0].revisions[0].approvalReference = "";
  rejects(missingReference, "INCOMPLETE_REVISION");
});

test("clarification revisions are contiguous and cannot mutate normative identity", () => {
  const valid = copy();
  const first = valid.requirements[0].revisions[0];
  valid.requirements[0].revisions.push({
    ...structuredClone(first), revision: 2, normativeStatement: `${first.normativeStatement} Clarified.`,
  });
  assert.equal(validateArchitectureRequirementRegistry(valid), valid);

  const mutation = structuredClone(valid);
  mutation.requirements[0].revisions[1].title = "A different normative identity";
  rejects(mutation, "NORMATIVE_IDENTITY_MUTATION");

  const gap = copy();
  gap.requirements[0].revisions.push({ ...structuredClone(first), revision: 3 });
  rejects(gap, "NONCONTIGUOUS_REVISION");
});

test("supersession preserves both identities and requires a complete bidirectional relationship", () => {
  const registry = copy();
  const predecessor = registry.requirements[0];
  const successor = registry.requirements[1];
  predecessor.lifecycle = "SUPERSEDED";
  predecessor.supersededBy = successor.requirementId;
  successor.supersedes = predecessor.requirementId;
  assert.equal(validateArchitectureRequirementRegistry(registry), registry);

  const missing = copy();
  missing.requirements[0].lifecycle = "SUPERSEDED";
  missing.requirements[0].supersededBy = "NRDC-REQ-CUST-9999";
  rejects(missing, "MISSING_SUCCESSOR");
});

test("self-supersession, conflicting links, and supersession cycles fail", () => {
  const self = copy();
  self.requirements[0].supersededBy = self.requirements[0].requirementId;
  rejects(self, "SELF_SUPERSESSION");

  const conflict = copy();
  conflict.requirements[0].lifecycle = "SUPERSEDED";
  conflict.requirements[0].supersededBy = conflict.requirements[1].requirementId;
  rejects(conflict, "CONFLICTING_SUPERSESSION");

  const cycle = copy();
  const a = cycle.requirements[0];
  const b = cycle.requirements[1];
  a.lifecycle = "SUPERSEDED";
  b.lifecycle = "SUPERSEDED";
  a.supersededBy = b.requirementId;
  a.supersedes = b.requirementId;
  b.supersededBy = a.requirementId;
  b.supersedes = a.requirementId;
  rejects(cycle, "SUPERSESSION_CYCLE");
});

test("canonical records contain no candidate identity and registry runtime has no FAFO or provider import", () => {
  assert.equal(JSON.stringify(customizationRequirementRegistry).includes("CUST-CAND-"), false);
  const source = readFileSync(new URL("../../lib/foundation/customization-requirements.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from ["'](?:\.\.\/store|\.\.\/integrations|.*paypal|.*stripe|.*cloudflare)/i);
  assert.doesNotMatch(source, /REUSABLE_FAFO_ASSET|CUST-CAND-/);
});
