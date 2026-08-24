export type ModuleId = string;
export type CapabilityId = string;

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

const STABLE_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const assertUnique = (label: string, values: readonly string[] = []) => {
  if (new Set(values).size !== values.length) {
    throw new ModuleCompositionError(`${label} must not contain duplicates.`);
  }
};

/** Defines the machine-readable contract new NRDC modules target. */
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
  "ACTIVE",
  "DEGRADED",
  "CONTAINED",
  "QUARANTINED",
  "RECOVERY_VALIDATION",
  "DISABLED",
] as const;
export type ModuleHealthState = (typeof MODULE_HEALTH_STATES)[number];

export type ModuleHealthSnapshot = Readonly<{
  moduleId: ModuleId;
  tenantId?: string;
  state: ModuleHealthState;
  reasonCode?: string;
  initiatedBy: "SYSTEM" | "OPERATOR";
  changedAt: string;
  recoveryValidation?: Readonly<{
    outcome: "PASSED";
    validatedAt: string;
    validatorRef: string;
  }>;
}>;

export interface ModuleHealthRepository {
  current(moduleId: ModuleId, tenantId?: string): Promise<ModuleHealthSnapshot>;
  transition(next: ModuleHealthSnapshot): Promise<ModuleHealthSnapshot>;
}

export function transitionModuleHealth(
  current: ModuleHealthSnapshot,
  next: ModuleHealthSnapshot,
): ModuleHealthSnapshot {
  if (current.moduleId !== next.moduleId || current.tenantId !== next.tenantId) {
    throw new ModuleCompositionError("Module health transitions cannot change module or tenant scope.");
  }
  if (next.state === "ACTIVE" && current.state !== "ACTIVE" && !next.recoveryValidation) {
    throw new ModuleCompositionError("Restoring a module to ACTIVE requires recovery validation.");
  }
  return Object.freeze({
    ...next,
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
