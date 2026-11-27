export type ModuleId = string;
export type CapabilityId = string;
export type CanonicalModuleId = `NRDC-MOD-${string}`;

const CANONICAL_MODULE_ID = /^NRDC-MOD-\d{4}$/;

export const MODULE_MANIFEST_SCHEMA_VERSION = 1 as const;
export const MODULE_LIFECYCLE_STATES = [
  "EXPERIMENTAL",
  "SUPPORTED",
  "DEPRECATED",
  "RETIRED",
] as const;
export type ModuleLifecycleState = (typeof MODULE_LIFECYCLE_STATES)[number];

export type ModuleManifestV1 = Readonly<{
  schemaVersion: typeof MODULE_MANIFEST_SCHEMA_VERSION;
  id: ModuleId;
  version: string;
  lifecycle: ModuleLifecycleState;
  scope: "GLOBAL" | "TENANT" | "GLOBAL_OR_TENANT";
  owner: Readonly<{
    organization: string;
    package: string;
    source: string;
  }>;
  justificationRef: string;
  capabilities: readonly CapabilityId[];
  dependencies?: Readonly<{
    required?: readonly ModuleId[];
    optional?: readonly ModuleId[];
    incompatible?: readonly ModuleId[];
    supersedes?: readonly ModuleId[];
  }>;
  compatibility: Readonly<{
    platform: string;
    modules?: Readonly<Record<ModuleId, string>>;
  }>;
  requirements?: Readonly<{
    infrastructure?: readonly string[];
    configuration?: readonly string[];
    migrations?: readonly string[];
  }>;
  deployment?: Readonly<{
    artifacts?: readonly string[];
    migrationIds?: readonly string[];
  }>;
  supportTier?: string;
  licensingRef?: string;
  pricingRef?: string;
  securityCharacteristics?: readonly string[];
  complianceCharacteristics?: readonly string[];
}>;

/**
 * Compatibility shape for manifests created before the Control Plane contract.
 * It is intentionally excluded from the canonical registry and cannot establish
 * canonical module authority. CP-T1C will migrate the remaining provider users.
 */
export type LegacyModuleManifestV1 = ModuleManifestV1;

export const MODULE_DEPENDENCY_CLASSES = [
  "REQUIRED",
  "OPTIONAL",
  "FALLBACK",
  "DEGRADED",
  "OPERATIONAL",
  "PROHIBITED",
] as const;
export type ModuleDependencyClass = (typeof MODULE_DEPENDENCY_CLASSES)[number];

export const MODULE_IMPLEMENTATION_TYPES = [
  "FOUNDATION",
  "SERVICE",
  "ADAPTER",
  "POLICY",
  "READ_MODEL",
] as const;
export type ModuleImplementationType = (typeof MODULE_IMPLEMENTATION_TYPES)[number];

export const MODULE_FAILURE_MODES = [
  "FAIL_CLOSED",
  "FAIL_DEGRADED",
  "FAIL_OVER",
  "ISOLATE",
] as const;
export type ModuleFailureMode = (typeof MODULE_FAILURE_MODES)[number];

export const MODULE_CONTINUITY_CLASSES = [
  "STATELESS",
  "STATE_COMPATIBLE",
  "STATE_RECONCILIATION_REQUIRED",
  "NON_FAILOVERABLE",
] as const;
export type ModuleContinuityClass = (typeof MODULE_CONTINUITY_CLASSES)[number];

export const MODULE_ROADMAP_CLASSIFICATIONS = ["V1", "V2", "V2.5"] as const;
export type ModuleRoadmapClassification = (typeof MODULE_ROADMAP_CLASSIFICATIONS)[number];

export const MODULE_CUSTOMER_IMPACT_CLASSES = [
  "NONE",
  "INTERNAL",
  "DEGRADED_EXPERIENCE",
  "TRANSACTION_BLOCKED",
  "PUBLIC_UNAVAILABLE",
] as const;
export type ModuleCustomerImpactClass = (typeof MODULE_CUSTOMER_IMPACT_CLASSES)[number];

export type CanonicalModuleDependency = Readonly<{
  moduleId: CanonicalModuleId;
  classification: ModuleDependencyClass;
  capabilities: readonly CapabilityId[];
  rationale: string;
}>;

export type CanonicalModuleManifestV1 = Readonly<{
  schemaVersion: typeof MODULE_MANIFEST_SCHEMA_VERSION;
  id: CanonicalModuleId;
  aliases: readonly ModuleId[];
  name: string;
  version: string;
  lifecycle: ModuleLifecycleState;
  scope: "GLOBAL" | "TENANT" | "GLOBAL_OR_TENANT";
  owner: Readonly<{
    organization: string;
    package: string;
    source: string;
  }>;
  justificationRef: string;
  capabilities: readonly CapabilityId[];
  implementation: Readonly<{
    type: ModuleImplementationType;
    providerBinding:
      | Readonly<{ kind: "PROVIDER_NEUTRAL" }>
      | Readonly<{ kind: "PROVIDER_BOUND"; provider: string }>;
  }>;
  dependencies: readonly CanonicalModuleDependency[];
  compatibility: Readonly<{
    platform: string;
    modules: Readonly<Record<CanonicalModuleId, string>>;
  }>;
  configurationRequirements: readonly string[];
  healthContract:
    | Readonly<{
        applicability: "APPLICABLE";
        evidence: readonly string[];
        freshness: string;
      }>
    | Readonly<{ applicability: "NOT_APPLICABLE"; justification: string }>;
  failureContract: Readonly<{
    modes: readonly ModuleFailureMode[];
    blastRadius: string;
  }>;
  degradedModeContract:
    | Readonly<{ mode: "NONE"; reason: string }>
    | Readonly<{ mode: "DECLARED"; capabilities: readonly CapabilityId[]; constraints: string }>;
  isolationContract: string;
  replacementContract: string;
  continuityContract: Readonly<{
    classification: ModuleContinuityClass;
    strategy: string;
  }>;
  recoveryContract: string;
  requalificationContract: string;
  reentryContract: string;
  securityBoundary: string;
  dataAuthority: string;
  persistenceAuthority: string;
  observabilityContract: string;
  evidenceContract: string;
  customerImpact: ModuleCustomerImpactClass;
  roadmap: Readonly<{
    classification: ModuleRoadmapClassification;
    status: "COMPLETE" | "PARTIAL" | "FOUNDATION" | "HOOK" | "PLANNED";
  }>;
}>;

export type CanonicalModuleRegistry = Readonly<{
  manifests: ReadonlyMap<CanonicalModuleId, CanonicalModuleManifestV1>;
  aliases: ReadonlyMap<ModuleId, CanonicalModuleId>;
  canonicalIds: ReadonlySet<CanonicalModuleId>;
}>;

export type CanonicalModuleAliasBinding = Readonly<{
  canonicalId: CanonicalModuleId;
  aliases: readonly ModuleId[];
}>;

const STABLE_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const assertUnique = (label: string, values: readonly string[] = []) => {
  if (new Set(values).size !== values.length) {
    throw new ModuleCompositionError(`${label} must not contain duplicates.`);
  }
};

const assertText = (label: string, value: string) => {
  if (!value.trim()) throw new ModuleCompositionError(`${label} must not be empty.`);
};

const freezeCanonicalManifest = (
  input: CanonicalModuleManifestV1,
): CanonicalModuleManifestV1 => Object.freeze({
  ...input,
  aliases: Object.freeze([...input.aliases]),
  owner: Object.freeze({ ...input.owner }),
  capabilities: Object.freeze([...input.capabilities]),
  implementation: Object.freeze({
    ...input.implementation,
    providerBinding: Object.freeze({ ...input.implementation.providerBinding }),
  }),
  dependencies: Object.freeze(input.dependencies.map((dependency) => Object.freeze({
    ...dependency,
    capabilities: Object.freeze([...dependency.capabilities]),
  }))),
  compatibility: Object.freeze({
    ...input.compatibility,
    modules: Object.freeze({ ...input.compatibility.modules }),
  }),
  configurationRequirements: Object.freeze([...input.configurationRequirements]),
  healthContract: Object.freeze({
    ...input.healthContract,
    ...(input.healthContract.applicability === "APPLICABLE"
      ? { evidence: Object.freeze([...input.healthContract.evidence]) }
      : {}),
  }),
  failureContract: Object.freeze({
    ...input.failureContract,
    modes: Object.freeze([...input.failureContract.modes]),
  }),
  degradedModeContract: Object.freeze({
    ...input.degradedModeContract,
    ...(input.degradedModeContract.mode === "DECLARED"
      ? { capabilities: Object.freeze([...input.degradedModeContract.capabilities]) }
      : {}),
  }),
  continuityContract: Object.freeze({ ...input.continuityContract }),
  roadmap: Object.freeze({ ...input.roadmap }),
});

/** Defines the sole authoritative Control Plane manifest shape. */
export function defineCanonicalModuleManifest(
  input: CanonicalModuleManifestV1,
): CanonicalModuleManifestV1 {
  if (input.schemaVersion !== MODULE_MANIFEST_SCHEMA_VERSION) {
    throw new ModuleCompositionError(`Unsupported module manifest schema: ${input.schemaVersion}`);
  }
  if (!CANONICAL_MODULE_ID.test(input.id)) {
    throw new ModuleCompositionError(`Invalid canonical module ID: ${input.id}`);
  }
  if (!SEMVER.test(input.version)) {
    throw new ModuleCompositionError(`Invalid module version: ${input.version}`);
  }
  if (!(MODULE_LIFECYCLE_STATES as readonly string[]).includes(input.lifecycle)) {
    throw new ModuleCompositionError(`Invalid module lifecycle: ${input.lifecycle}`);
  }
  if (!["GLOBAL", "TENANT", "GLOBAL_OR_TENANT"].includes(input.scope)) {
    throw new ModuleCompositionError(`Invalid module scope: ${input.scope}`);
  }
  if (!(MODULE_IMPLEMENTATION_TYPES as readonly string[]).includes(input.implementation.type)) {
    throw new ModuleCompositionError(`Invalid implementation type for ${input.id}.`);
  }
  if (input.implementation.providerBinding.kind === "PROVIDER_BOUND") {
    assertText(`Provider binding for ${input.id}`, input.implementation.providerBinding.provider);
  }
  assertText(`Name for ${input.id}`, input.name);
  assertText(`Owner organization for ${input.id}`, input.owner.organization);
  assertText(`Owner package for ${input.id}`, input.owner.package);
  assertText(`Owner source for ${input.id}`, input.owner.source);
  assertText(`Justification for ${input.id}`, input.justificationRef);
  assertText(`Platform compatibility for ${input.id}`, input.compatibility.platform);
  assertText(`Isolation contract for ${input.id}`, input.isolationContract);
  assertText(`Replacement contract for ${input.id}`, input.replacementContract);
  assertText(`Continuity strategy for ${input.id}`, input.continuityContract.strategy);
  assertText(`Recovery contract for ${input.id}`, input.recoveryContract);
  assertText(`Requalification contract for ${input.id}`, input.requalificationContract);
  assertText(`Re-entry contract for ${input.id}`, input.reentryContract);
  assertText(`Security boundary for ${input.id}`, input.securityBoundary);
  assertText(`Data authority for ${input.id}`, input.dataAuthority);
  assertText(`Persistence authority for ${input.id}`, input.persistenceAuthority);
  assertText(`Observability contract for ${input.id}`, input.observabilityContract);
  assertText(`Evidence contract for ${input.id}`, input.evidenceContract);
  assertText(`Blast radius for ${input.id}`, input.failureContract.blastRadius);
  if (input.capabilities.length === 0) {
    throw new ModuleCompositionError(`Module ${input.id} must declare at least one capability.`);
  }
  if (input.failureContract.modes.length === 0) {
    throw new ModuleCompositionError(`Module ${input.id} must declare at least one failure mode.`);
  }
  if (input.healthContract.applicability === "APPLICABLE") {
    if (input.healthContract.evidence.length === 0) {
      throw new ModuleCompositionError(`Module ${input.id} must declare health evidence.`);
    }
    assertText(`Health freshness for ${input.id}`, input.healthContract.freshness);
  } else {
    assertText(`Health non-applicability for ${input.id}`, input.healthContract.justification);
  }
  if (input.degradedModeContract.mode === "DECLARED") {
    if (input.degradedModeContract.capabilities.length === 0) {
      throw new ModuleCompositionError(`Module ${input.id} must identify degraded capabilities.`);
    }
    assertText(`Degraded constraints for ${input.id}`, input.degradedModeContract.constraints);
  } else {
    assertText(`No-degraded-mode reason for ${input.id}`, input.degradedModeContract.reason);
  }
  assertUnique("Capabilities", input.capabilities);
  assertUnique("Module aliases", input.aliases);
  if (input.aliases.some((alias) => CANONICAL_MODULE_ID.test(alias))) {
    throw new ModuleCompositionError(`Module ${input.id} cannot use a canonical ID as an alias.`);
  }
  for (const dependency of input.dependencies) {
    if (!CANONICAL_MODULE_ID.test(dependency.moduleId) || dependency.moduleId === input.id) {
      throw new ModuleCompositionError(`Module ${input.id} declares an invalid dependency.`);
    }
    if (!(MODULE_DEPENDENCY_CLASSES as readonly string[]).includes(dependency.classification)) {
      throw new ModuleCompositionError(`Module ${input.id} declares an invalid dependency class.`);
    }
    if (dependency.capabilities.length === 0) {
      throw new ModuleCompositionError(`Module ${input.id} dependency capabilities must not be empty.`);
    }
    assertText(`Dependency rationale for ${input.id}`, dependency.rationale);
  }
  const dependencyKeys = input.dependencies.map(
    ({ moduleId, classification }) => `${moduleId}:${classification}`,
  );
  assertUnique("Classified module dependencies", dependencyKeys);
  return freezeCanonicalManifest(input);
}

export function defineCanonicalModuleRegistry(
  manifests: readonly CanonicalModuleManifestV1[],
  identityBindings: readonly CanonicalModuleAliasBinding[] = [],
): CanonicalModuleRegistry {
  const byId = new Map<CanonicalModuleId, CanonicalModuleManifestV1>();
  const aliases = new Map<ModuleId, CanonicalModuleId>();
  const canonicalIds = new Set<CanonicalModuleId>();
  const boundIdentityIds = new Set<CanonicalModuleId>();
  const bindAlias = (alias: ModuleId, canonicalId: CanonicalModuleId) => {
    if (CANONICAL_MODULE_ID.test(alias)) {
      throw new ModuleCompositionError(`Canonical module ID ${alias} cannot be a legacy alias.`);
    }
    const existing = aliases.get(alias);
    if (existing && existing !== canonicalId) {
      throw new ModuleCompositionError(`Legacy alias ${alias} cannot name multiple canonical modules.`);
    }
    aliases.set(alias, canonicalId);
  };
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) {
      throw new ModuleCompositionError(`Duplicate canonical module ID: ${manifest.id}`);
    }
    byId.set(manifest.id, manifest);
    canonicalIds.add(manifest.id);
    for (const alias of manifest.aliases) bindAlias(alias, manifest.id);
  }
  for (const binding of identityBindings) {
    if (!CANONICAL_MODULE_ID.test(binding.canonicalId)) {
      throw new ModuleCompositionError(`Invalid canonical module ID: ${binding.canonicalId}`);
    }
    if (boundIdentityIds.has(binding.canonicalId)) {
      throw new ModuleCompositionError(`Duplicate canonical module ID: ${binding.canonicalId}`);
    }
    boundIdentityIds.add(binding.canonicalId);
    canonicalIds.add(binding.canonicalId);
    assertUnique(`Aliases for ${binding.canonicalId}`, binding.aliases);
    for (const alias of binding.aliases) bindAlias(alias, binding.canonicalId);
  }
  return Object.freeze({ manifests: byId, aliases, canonicalIds });
}

export function canonicalModuleId(
  registry: CanonicalModuleRegistry,
  identity: ModuleId,
): CanonicalModuleId | undefined {
  if (CANONICAL_MODULE_ID.test(identity)) {
    return registry.canonicalIds.has(identity as CanonicalModuleId)
      ? identity as CanonicalModuleId
      : undefined;
  }
  return registry.aliases.get(identity);
}

/**
 * @deprecated Compatibility parser for pre-Control-Plane manifests only.
 * New NRDC declarations must use defineCanonicalModuleManifest and cannot enter
 * the canonical registry through this function.
 */
export function defineModuleManifest(input: ModuleManifestV1): ModuleManifestV1 {
  if (input.schemaVersion !== MODULE_MANIFEST_SCHEMA_VERSION) {
    throw new ModuleCompositionError(`Unsupported module manifest schema: ${input.schemaVersion}`);
  }
  if (!STABLE_ID.test(input.id)) {
    throw new ModuleCompositionError(`Invalid stable module ID: ${input.id}`);
  }
  if (!SEMVER.test(input.version)) {
    throw new ModuleCompositionError(`Invalid module version: ${input.version}`);
  }
  if (!(MODULE_LIFECYCLE_STATES as readonly string[]).includes(input.lifecycle)) {
    throw new ModuleCompositionError(`Invalid module lifecycle: ${input.lifecycle}`);
  }
  if (!["GLOBAL", "TENANT", "GLOBAL_OR_TENANT"].includes(input.scope)) {
    throw new ModuleCompositionError(`Invalid module scope: ${input.scope}`);
  }
  if (!input.owner.organization.trim() || !input.owner.package.trim() || !input.owner.source.trim()) {
    throw new ModuleCompositionError(`Module ${input.id} must declare owner, package, and source.`);
  }
  if (!input.justificationRef.trim()) {
    throw new ModuleCompositionError(`Module ${input.id} must reference its approved justification.`);
  }
  if (!input.compatibility.platform.trim()) {
    throw new ModuleCompositionError(`Module ${input.id} must declare platform compatibility.`);
  }

  const dependencies = input.dependencies ?? {};
  const dependencyGroups = [
    dependencies.required ?? [],
    dependencies.optional ?? [],
    dependencies.incompatible ?? [],
    dependencies.supersedes ?? [],
  ];
  if (input.capabilities.some((capability) => !STABLE_ID.test(capability))) {
    throw new ModuleCompositionError(`Module ${input.id} declares an invalid capability ID.`);
  }
  if (dependencyGroups.flat().some((moduleId) => !STABLE_ID.test(moduleId))) {
    throw new ModuleCompositionError(`Module ${input.id} declares an invalid dependency ID.`);
  }
  assertUnique("Capabilities", input.capabilities);
  dependencyGroups.forEach((values) => assertUnique("Module dependencies", values));
  if (dependencyGroups.some((values) => values.includes(input.id))) {
    throw new ModuleCompositionError(`Module ${input.id} cannot depend on or replace itself.`);
  }
  const installed = new Set([...(dependencies.required ?? []), ...(dependencies.optional ?? [])]);
  if ((dependencies.incompatible ?? []).some((moduleId) => installed.has(moduleId))) {
    throw new ModuleCompositionError(`Module ${input.id} has contradictory dependencies.`);
  }

  return Object.freeze({
    ...input,
    owner: Object.freeze({ ...input.owner }),
    capabilities: Object.freeze([...input.capabilities]),
    dependencies: Object.freeze({
      required: Object.freeze([...(dependencies.required ?? [])]),
      optional: Object.freeze([...(dependencies.optional ?? [])]),
      incompatible: Object.freeze([...(dependencies.incompatible ?? [])]),
      supersedes: Object.freeze([...(dependencies.supersedes ?? [])]),
    }),
    compatibility: Object.freeze({
      ...input.compatibility,
      modules: input.compatibility.modules
        ? Object.freeze({ ...input.compatibility.modules })
        : undefined,
    }),
  });
}

export const MODULE_HEALTH_STATES = [
  "HEALTHY",
  "DEGRADED",
  "STALE",
  "UNCERTAIN",
  "FAILED",
  "QUARANTINED",
  "RECOVERING",
  "REQUALIFYING",
] as const;
export type ModuleHealthState = (typeof MODULE_HEALTH_STATES)[number];

export const MODULE_OPERATIONAL_STATES = ["ENABLED", "DISABLED"] as const;
export type ModuleOperationalState = (typeof MODULE_OPERATIONAL_STATES)[number];

/**
 * Persistence/payment compatibility only. These values are not canonical
 * capability health and cannot qualify work under the Control Plane contract.
 * CP-T1B/CP-T1C remove their remaining runtime consumers.
 */
export const LEGACY_MODULE_RUNTIME_STATES = [
  "ACTIVE",
  "DEGRADED",
  "CONTAINED",
  "QUARANTINED",
  "RECOVERY_VALIDATION",
  "DISABLED",
] as const;
export type LegacyModuleRuntimeState = (typeof LEGACY_MODULE_RUNTIME_STATES)[number];

export type CapabilityHealthSnapshot = Readonly<{
  moduleId: CanonicalModuleId;
  tenantId?: string;
  capability: CapabilityId;
  state: ModuleHealthState;
  evidenceRef?: string;
  observedAt?: string;
  freshUntil?: string;
  reasonCode?: string;
}>;

export type ModuleOperationalSnapshot = Readonly<{
  moduleId: CanonicalModuleId;
  tenantId?: string;
  state: ModuleOperationalState;
  registered: boolean;
  configured: boolean;
}>;

export type ModuleHealthEvidence = Readonly<{
  evidenceRef?: string;
  observedAt?: string;
  freshUntil?: string;
  implementationRef?: string;
  requiredDependenciesHealthy?: boolean;
  dependencyAssessmentRef?: string;
  dependenciesAssessedAt?: string;
  decisionActorRef?: string;
  decisionServiceRef?: string;
}>;

export type ModuleCapabilityAdmissionInput = Readonly<{
  manifest: CanonicalModuleManifestV1;
  operational: ModuleOperationalSnapshot;
  health: CapabilityHealthSnapshot;
  requiredDependenciesHealthy: boolean;
  authorized: boolean;
}>;

export type ModuleHealthSnapshot = Readonly<{
  moduleId: ModuleId;
  canonicalModuleId?: CanonicalModuleId;
  capabilityId?: CapabilityId;
  tenantId?: string;
  state: ModuleHealthState | LegacyModuleRuntimeState;
  operationalState?: ModuleOperationalState;
  reasonCode?: string;
  initiatedBy: "SYSTEM" | "OPERATOR";
  changedAt: string;
  version?: number;
  evidence?: ModuleHealthEvidence;
  recoveryValidation?: Readonly<{
    outcome: "PASSED";
    validatedAt: string;
    validatorRef: string;
  }>;
}>;

const validTimestamp = (value?: string): boolean =>
  Boolean(value && !Number.isNaN(Date.parse(value)));

const completeHealthEvidence = (snapshot: ModuleHealthSnapshot): boolean => {
  const evidence = snapshot.evidence;
  if (
    !evidence?.evidenceRef?.trim()
    || !validTimestamp(evidence.observedAt)
    || !validTimestamp(evidence.freshUntil)
    || !evidence.implementationRef?.trim()
    || evidence.requiredDependenciesHealthy !== true
    || !evidence.dependencyAssessmentRef?.trim()
    || !validTimestamp(evidence.dependenciesAssessedAt)
  ) return false;
  if (Date.parse(evidence.observedAt!) >= Date.parse(evidence.freshUntil!)) return false;
  return snapshot.initiatedBy === "OPERATOR"
    ? Boolean(evidence.decisionActorRef?.trim())
    : Boolean(evidence.decisionServiceRef?.trim());
};

export function evaluateDurableModuleHealth(
  snapshot: ModuleHealthSnapshot,
  evaluatedAt: Date,
): ModuleHealthSnapshot {
  if (Number.isNaN(evaluatedAt.getTime())) {
    throw new ModuleCompositionError("Module health evaluation requires a valid clock value.");
  }
  if (snapshot.state !== "HEALTHY" && snapshot.state !== "DEGRADED") {
    return snapshot;
  }
  if (!snapshot.evidence) {
    return Object.freeze({ ...snapshot, state: "UNCERTAIN", reasonCode: "NO_HEALTH_EVIDENCE" });
  }
  if (!completeHealthEvidence(snapshot)) {
    return Object.freeze({ ...snapshot, state: "UNCERTAIN", reasonCode: "INCOMPLETE_HEALTH_EVIDENCE" });
  }
  if (snapshot.operationalState !== "ENABLED") {
    return Object.freeze({ ...snapshot, state: "UNCERTAIN", reasonCode: "MODULE_OPERATIONALLY_DISABLED" });
  }
  if (
    Date.parse(snapshot.evidence.observedAt!) > evaluatedAt.getTime()
    || Date.parse(snapshot.evidence.dependenciesAssessedAt!) > evaluatedAt.getTime()
  ) {
    return Object.freeze({ ...snapshot, state: "UNCERTAIN", reasonCode: "HEALTH_EVIDENCE_NOT_YET_OBSERVED" });
  }
  if (Date.parse(snapshot.evidence.freshUntil!) <= evaluatedAt.getTime()) {
    return Object.freeze({ ...snapshot, state: "STALE", reasonCode: "HEALTH_EVIDENCE_EXPIRED" });
  }
  return snapshot;
}

export function capabilityHealthFromDurable(
  snapshot: DurableModuleHealthSnapshot,
  evaluatedAt: Date,
): CapabilityHealthSnapshot {
  const evaluated = evaluateDurableModuleHealth(snapshot, evaluatedAt);
  return defineCapabilityHealthSnapshot({
    moduleId: snapshot.canonicalModuleId,
    tenantId: snapshot.tenantId,
    capability: snapshot.capabilityId,
    state: evaluated.state as ModuleHealthState,
    evidenceRef: evaluated.evidence?.evidenceRef,
    observedAt: evaluated.evidence?.observedAt,
    freshUntil: evaluated.evidence?.freshUntil,
    reasonCode: evaluated.reasonCode,
  });
}

export type DurableModuleHealthSnapshot = ModuleHealthSnapshot & Readonly<{
  canonicalModuleId: CanonicalModuleId;
  capabilityId: CapabilityId;
  state: ModuleHealthState;
  operationalState: ModuleOperationalState;
  version: number;
}>;

export function capabilityHealthCanServe(
  health: CapabilityHealthSnapshot,
  manifest: CanonicalModuleManifestV1,
): boolean {
  if (health.moduleId !== manifest.id || !manifest.capabilities.includes(health.capability)) {
    return false;
  }
  if (health.state === "HEALTHY") {
    return Boolean(health.evidenceRef && health.observedAt && health.freshUntil);
  }
  if (health.state !== "DEGRADED" || manifest.degradedModeContract.mode !== "DECLARED") {
    return false;
  }
  return manifest.degradedModeContract.capabilities.includes(health.capability)
    && Boolean(health.evidenceRef && health.observedAt && health.freshUntil);
}

export function defineCapabilityHealthSnapshot(
  input: CapabilityHealthSnapshot,
): CapabilityHealthSnapshot {
  if (!CANONICAL_MODULE_ID.test(input.moduleId)) {
    throw new ModuleCompositionError(`Invalid canonical module ID: ${input.moduleId}`);
  }
  if (!STABLE_ID.test(input.capability)) {
    throw new ModuleCompositionError(`Invalid capability ID: ${input.capability}`);
  }
  if (!(MODULE_HEALTH_STATES as readonly string[]).includes(input.state)) {
    throw new ModuleCompositionError(`Invalid capability health state: ${input.state}`);
  }
  if (["HEALTHY", "DEGRADED"].includes(input.state)) {
    assertText(`Health evidence for ${input.moduleId}`, input.evidenceRef ?? "");
    assertText(`Health observation time for ${input.moduleId}`, input.observedAt ?? "");
    assertText(`Health freshness boundary for ${input.moduleId}`, input.freshUntil ?? "");
  }
  for (const [label, timestamp] of [
    ["observedAt", input.observedAt],
    ["freshUntil", input.freshUntil],
  ] as const) {
    if (timestamp && Number.isNaN(Date.parse(timestamp))) {
      throw new ModuleCompositionError(`${label} for ${input.moduleId} must be an ISO timestamp.`);
    }
  }
  return Object.freeze({ ...input });
}

/** Shared admission predicate; consumers begin enforcing it in CP-T1C. */
export function moduleCapabilityIsAdmitted(
  input: ModuleCapabilityAdmissionInput,
  evaluatedAt = new Date(),
): boolean {
  if (
    input.operational.moduleId !== input.manifest.id
    || input.health.moduleId !== input.manifest.id
    || input.operational.tenantId !== input.health.tenantId
  ) return false;
  if (
    input.operational.state !== "ENABLED"
    || !input.operational.registered
    || !input.operational.configured
    || !input.requiredDependenciesHealthy
    || !input.authorized
    || !capabilityHealthCanServe(input.health, input.manifest)
  ) return false;
  return !input.health.freshUntil || Date.parse(input.health.freshUntil) > evaluatedAt.getTime();
}

export interface ModuleHealthRepository {
  current(
    moduleId: ModuleId,
    tenantId?: string,
    capabilityId?: CapabilityId,
    evaluatedAt?: Date,
  ): Promise<ModuleHealthSnapshot>;
  currentIfPresent(
    moduleId: ModuleId,
    tenantId?: string,
    capabilityId?: CapabilityId,
    evaluatedAt?: Date,
  ): Promise<ModuleHealthSnapshot | null>;
  transition(
    next: ModuleHealthSnapshot,
    authorization?: import("./control-plane-authorization.ts").ControlPlaneHealthMutationAuthorization,
  ): Promise<ModuleHealthSnapshot>;
}

export function transitionModuleHealth(
  current: ModuleHealthSnapshot,
  next: ModuleHealthSnapshot,
): ModuleHealthSnapshot {
  const sameModule = current.canonicalModuleId && next.canonicalModuleId
    ? current.canonicalModuleId === next.canonicalModuleId
    : current.moduleId === next.moduleId;
  if (
    !sameModule
    || current.capabilityId !== next.capabilityId
    || current.tenantId !== next.tenantId
  ) {
    throw new ModuleCompositionError("Module health transitions cannot change module, capability, or tenant scope.");
  }
  if (next.state === "HEALTHY") {
    if (current.state === "QUARANTINED" || current.state === "RECOVERING") {
      throw new ModuleCompositionError(`${current.state} cannot transition directly to HEALTHY.`);
    }
    if (
      current.state === "REQUALIFYING"
      && !current.recoveryValidation
      && !next.recoveryValidation
    ) {
      throw new ModuleCompositionError("REQUALIFYING requires recovery validation before HEALTHY.");
    }
    if (current.state === "STALE") {
      const currentEvidence = current.evidence;
      const replacement = next.evidence;
      if (
        !replacement
        || !currentEvidence
        || replacement.evidenceRef === currentEvidence.evidenceRef
        || !validTimestamp(replacement.observedAt)
        || !validTimestamp(currentEvidence.observedAt)
        || Date.parse(replacement.observedAt!) <= Date.parse(currentEvidence.observedAt!)
      ) {
        throw new ModuleCompositionError("STALE requires fresh replacement evidence before HEALTHY.");
      }
    }
    const evaluated = evaluateDurableModuleHealth(next, new Date(next.changedAt));
    if (evaluated.state !== "HEALTHY") {
      throw new ModuleCompositionError("HEALTHY requires fresh affirmative qualification evidence.");
    }
  }
  if (next.state === "DEGRADED") {
    const evaluated = evaluateDurableModuleHealth(next, new Date(next.changedAt));
    if (evaluated.state !== "DEGRADED") {
      throw new ModuleCompositionError("DEGRADED requires fresh affirmative qualification evidence.");
    }
  }
  if (
    next.state === "ACTIVE"
    && current.state !== next.state
    && !next.recoveryValidation
  ) {
    throw new ModuleCompositionError(`Restoring a module to ${next.state} requires recovery validation.`);
  }
  return Object.freeze({
    ...next,
    evidence: next.evidence ? Object.freeze({ ...next.evidence }) : undefined,
    recoveryValidation: next.recoveryValidation
      ? Object.freeze({ ...next.recoveryValidation })
      : undefined,
  });
}

export type FoundationModuleDefinition<TConfiguration = unknown> = Readonly<{
  id: ModuleId;
  enabled: boolean;
  requiredModules?: readonly ModuleId[];
  optionalModules?: readonly ModuleId[];
  capabilities?: readonly CapabilityId[];
  configuration?: TConfiguration;
}>;

export type ResolvedFoundationModules = Readonly<{
  enabled: ReadonlyMap<ModuleId, FoundationModuleDefinition>;
  capabilities: ReadonlySet<CapabilityId>;
}>;

export class ModuleCompositionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleCompositionError";
  }
}

/** Static application composition validation, not a runtime package loader. */
export function resolveFoundationModules(
  definitions: readonly FoundationModuleDefinition[],
): ResolvedFoundationModules {
  const known = new Map<ModuleId, FoundationModuleDefinition>();

  for (const definition of definitions) {
    if (known.has(definition.id)) {
      throw new ModuleCompositionError(`Duplicate Foundation module: ${definition.id}`);
    }
    known.set(definition.id, definition);
  }

  const enabled = new Map([...known].filter(([, definition]) => definition.enabled));

  for (const definition of enabled.values()) {
    for (const dependency of definition.requiredModules ?? []) {
      if (!enabled.has(dependency)) {
        throw new ModuleCompositionError(
          `Enabled module ${definition.id} requires enabled module ${dependency}.`,
        );
      }
    }
  }

  return {
    enabled,
    capabilities: new Set(
      [...enabled.values()].flatMap((definition) => definition.capabilities ?? []),
    ),
  };
}

export function moduleIsEnabled(
  composition: ResolvedFoundationModules,
  moduleId: ModuleId,
): boolean {
  return composition.enabled.has(moduleId);
}

export function capabilityIsEnabled(
  composition: ResolvedFoundationModules,
  capability: CapabilityId,
): boolean {
  return composition.capabilities.has(capability);
}
