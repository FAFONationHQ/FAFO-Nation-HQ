export type TenantId = string;

export type PlatformScope =
  | Readonly<{ kind: "GLOBAL" }>
  | Readonly<{ kind: "TENANT"; tenantId: TenantId }>;

export function globalScope(): PlatformScope {
  return Object.freeze({ kind: "GLOBAL" });
}

export function tenantScope(tenantId: string): PlatformScope {
  const normalized = tenantId.trim();
  if (!normalized) throw new Error("Tenant scope requires a tenant ID.");
  return Object.freeze({ kind: "TENANT", tenantId: normalized });
}

export function scopeKey(scope: PlatformScope): string {
  return scope.kind === "GLOBAL" ? "global" : `tenant:${scope.tenantId}`;
}

export function sameScope(left: PlatformScope, right: PlatformScope): boolean {
  return scopeKey(left) === scopeKey(right);
}
