import type { ModuleId } from "./modules.ts";
import { scopeKey, type PlatformScope } from "./scope.ts";

export type ModuleConfigurationRecord = Readonly<{
  id: string;
  moduleId: ModuleId;
  scope: PlatformScope;
  environment: string;
  enabled: boolean;
  version: number;
  values: Readonly<Record<string, unknown>>;
  secretReferences: Readonly<Record<string, string>>;
  updatedAt: string;
}>;

export function moduleConfigurationKey(
  input: Pick<ModuleConfigurationRecord, "moduleId" | "scope" | "environment">,
): string {
  return `${scopeKey(input.scope)}:${input.environment.trim()}:${input.moduleId.trim()}`;
}

export function defineModuleConfiguration(
  input: ModuleConfigurationRecord,
): ModuleConfigurationRecord {
  if (!input.id.trim() || !input.moduleId.trim() || !input.environment.trim()) {
    throw new Error("Module configuration identity is incomplete.");
  }
  if (!Number.isSafeInteger(input.version) || input.version < 1) {
    throw new Error("Module configuration version must be a positive safe integer.");
  }
  if (!Number.isFinite(Date.parse(input.updatedAt))) {
    throw new Error("Module configuration timestamp is invalid.");
  }
  if (Object.keys(input.values).some((key) => /(credential|password|secret|token)/i.test(key))) {
    throw new Error("Secret values must be represented by secret references, not configuration values.");
  }
  return Object.freeze({
    ...input,
    values: Object.freeze({ ...input.values }),
    secretReferences: Object.freeze({ ...input.secretReferences }),
  });
}

export interface ModuleConfigurationRepository {
  find(input: {
    moduleId: ModuleId;
    scope: PlatformScope;
    environment: string;
  }): Promise<ModuleConfigurationRecord | null>;
  save(
    configuration: ModuleConfigurationRecord,
    expectedVersion?: number,
  ): Promise<ModuleConfigurationRecord>;
  export(scope: PlatformScope): Promise<readonly ModuleConfigurationRecord[]>;
}
