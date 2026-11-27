export const REQUIREMENT_LIFECYCLES = [
  "PROPOSED", "OWNER_APPROVED", "ACTIVE", "SUPERSEDED", "DEPRECATED",
] as const;
export type RequirementLifecycle = (typeof REQUIREMENT_LIFECYCLES)[number];

export const REQUIREMENT_CLASSIFICATIONS = ["BUILD_NOW", "HOOK_NOW", "LATER"] as const;
export type RequirementClassification = (typeof REQUIREMENT_CLASSIFICATIONS)[number];

export const REQUIREMENT_EVIDENCE_CLASSES = [
  "UNIT_STATIC", "DURABLE_REPLAY", "TENANT_OBJECT_AUTHORIZATION", "HISTORY_IDENTITY",
  "NEUTRAL_CONSUMER", "FAILURE_ADVERSARIAL", "ACCESSIBLE_FAFO_CONSUMPTION", "PRODUCTION_EVIDENCE",
] as const;
export type RequirementEvidenceClass = (typeof REQUIREMENT_EVIDENCE_CLASSES)[number];

export type ArchitectureRequirementRevision = Readonly<{
  revision: number;
  title: string;
  normativeStatement: string;
  architecturalDomain: string;
  architecturalProvenance: readonly number[];
  gm001ParentRefs: readonly number[];
  ownership: Readonly<{ nrdc: string; fafoConsumerObligation: string }>;
  classification: RequirementClassification;
  classificationDetail?: string;
  acceptanceEvidence: readonly RequirementEvidenceClass[];
  approvalAuthority: "OWNER";
  approvalReference: string;
}>;

export type ArchitectureRequirement = Readonly<{
  requirementId: string;
  lifecycle: RequirementLifecycle;
  revisions: readonly ArchitectureRequirementRevision[];
  supersedes?: string;
  supersededBy?: string;
}>;

export type ArchitectureRequirementRegistry = Readonly<{
  owner: "NRDC Architecture Requirement Registry";
  namespace: "NRDC-REQ-CUST-####";
  requirements: readonly ArchitectureRequirement[];
}>;

export class ArchitectureRequirementRegistryError extends Error {
  constructor(readonly code: string, readonly requirementId?: string) {
    super(requirementId ? `${code}:${requirementId}` : code);
    this.name = "ArchitectureRequirementRegistryError";
  }
}

const REQUIREMENT_ID = /^NRDC-REQ-CUST-\d{4}$/;
const forbiddenIdentity = (value: string): boolean =>
  value.startsWith("CUST-CAND-") || value.startsWith("NRDC-MOD-");
const text = (value: string): boolean => value.trim().length > 0;
const unique = <T>(values: readonly T[]): boolean => new Set(values).size === values.length;

const validateRevision = (requirementId: string, value: ArchitectureRequirementRevision): void => {
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) {
    throw new ArchitectureRequirementRegistryError("INVALID_REVISION", requirementId);
  }
  if (!text(value.title) || !text(value.normativeStatement) || !text(value.architecturalDomain)
    || !text(value.ownership.nrdc) || !text(value.ownership.fafoConsumerObligation)
    || !text(value.approvalReference) || value.approvalAuthority !== "OWNER") {
    throw new ArchitectureRequirementRegistryError("INCOMPLETE_REVISION", requirementId);
  }
  if (!REQUIREMENT_CLASSIFICATIONS.includes(value.classification)) {
    throw new ArchitectureRequirementRegistryError("INVALID_CLASSIFICATION", requirementId);
  }
  if (!unique(value.architecturalProvenance)
    || value.architecturalProvenance.some((pass) => !Number.isSafeInteger(pass) || pass < 1 || pass > 7)
    || !value.architecturalProvenance.includes(7)
    || !value.architecturalProvenance.some((pass) => pass < 7)) {
    throw new ArchitectureRequirementRegistryError("INVALID_PROVENANCE", requirementId);
  }
  if (!unique(value.gm001ParentRefs)
    || value.gm001ParentRefs.some((parent) => !Number.isSafeInteger(parent) || parent < 1 || parent > 55)) {
    throw new ArchitectureRequirementRegistryError("INVALID_GM001_REFERENCE", requirementId);
  }
  if (value.gm001ParentRefs.length === 0) {
    throw new ArchitectureRequirementRegistryError("MISSING_GM001_REFERENCE", requirementId);
  }
  if (!unique(value.acceptanceEvidence) || value.acceptanceEvidence.length === 0
    || value.acceptanceEvidence.some((item) => !REQUIREMENT_EVIDENCE_CLASSES.includes(item))) {
    throw new ArchitectureRequirementRegistryError("INVALID_ACCEPTANCE_EVIDENCE", requirementId);
  }
};

export function validateArchitectureRequirementRegistry(
  registry: ArchitectureRequirementRegistry,
): ArchitectureRequirementRegistry {
  if (registry.owner !== "NRDC Architecture Requirement Registry"
    || registry.namespace !== "NRDC-REQ-CUST-####") {
    throw new ArchitectureRequirementRegistryError("INVALID_REGISTRY_AUTHORITY");
  }
  const ids = registry.requirements.map((requirement) => requirement.requirementId);
  if (!unique(ids)) throw new ArchitectureRequirementRegistryError("DUPLICATE_REQUIREMENT_ID");
  const byId = new Map(registry.requirements.map((requirement) => [requirement.requirementId, requirement]));

  for (const requirement of registry.requirements) {
    const { requirementId } = requirement;
    if (forbiddenIdentity(requirementId) || !REQUIREMENT_ID.test(requirementId)) {
      throw new ArchitectureRequirementRegistryError("INVALID_REQUIREMENT_ID", requirementId);
    }
    if (!REQUIREMENT_LIFECYCLES.includes(requirement.lifecycle)) {
      throw new ArchitectureRequirementRegistryError("INVALID_LIFECYCLE", requirementId);
    }
    if (requirement.revisions.length === 0) {
      throw new ArchitectureRequirementRegistryError("MISSING_REVISION", requirementId);
    }
    const revisions = [...requirement.revisions].sort((a, b) => a.revision - b.revision);
    if (!unique(revisions.map((revision) => revision.revision))
      || revisions.some((revision, index) => revision.revision !== index + 1)) {
      throw new ArchitectureRequirementRegistryError("NONCONTIGUOUS_REVISION", requirementId);
    }
    revisions.forEach((revision) => validateRevision(requirementId, revision));
    const identity = revisions[0];
    if (revisions.some((revision) => revision.title !== identity.title
      || revision.architecturalDomain !== identity.architecturalDomain)) {
      throw new ArchitectureRequirementRegistryError("NORMATIVE_IDENTITY_MUTATION", requirementId);
    }
    if (["OWNER_APPROVED", "ACTIVE", "SUPERSEDED"].includes(requirement.lifecycle)
      && revisions.at(-1)?.approvalAuthority !== "OWNER") {
      throw new ArchitectureRequirementRegistryError("MISSING_APPROVED_AUTHORITY", requirementId);
    }
    if (requirement.supersedes === requirementId || requirement.supersededBy === requirementId) {
      throw new ArchitectureRequirementRegistryError("SELF_SUPERSESSION", requirementId);
    }
    if (requirement.supersedes && !byId.has(requirement.supersedes)) {
      throw new ArchitectureRequirementRegistryError("MISSING_SUPERSEDED_REQUIREMENT", requirementId);
    }
    if (requirement.lifecycle === "SUPERSEDED") {
      if (!requirement.supersededBy || !byId.has(requirement.supersededBy)) {
        throw new ArchitectureRequirementRegistryError("MISSING_SUCCESSOR", requirementId);
      }
    } else if (requirement.supersededBy) {
      throw new ArchitectureRequirementRegistryError("INVALID_SUCCESSOR_STATE", requirementId);
    }
    if (requirement.lifecycle === "DEPRECATED" && requirement.supersededBy) {
      throw new ArchitectureRequirementRegistryError("DEPRECATED_AS_ACTIVE_AUTHORITY", requirementId);
    }
  }

  for (const requirement of registry.requirements) {
    if (requirement.supersededBy) {
      const successor = byId.get(requirement.supersededBy)!;
      if (successor.supersedes !== requirement.requirementId) {
        throw new ArchitectureRequirementRegistryError("CONFLICTING_SUPERSESSION", requirement.requirementId);
      }
    }
    if (requirement.supersedes) {
      const predecessor = byId.get(requirement.supersedes)!;
      if (predecessor.supersededBy !== requirement.requirementId || predecessor.lifecycle !== "SUPERSEDED") {
        throw new ArchitectureRequirementRegistryError("CONFLICTING_SUPERSESSION", requirement.requirementId);
      }
    }
  }

  for (const requirement of registry.requirements) {
    const visited = new Set<string>();
    let cursor: ArchitectureRequirement | undefined = requirement;
    while (cursor?.supersededBy) {
      if (visited.has(cursor.requirementId)) {
        throw new ArchitectureRequirementRegistryError("SUPERSESSION_CYCLE", requirement.requirementId);
      }
      visited.add(cursor.requirementId);
      cursor = byId.get(cursor.supersededBy);
    }
  }
  return registry;
}

