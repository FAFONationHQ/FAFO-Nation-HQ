import type { CanonicalModuleId } from "./modules.ts";

export const CONTROL_PLANE_PROTECTED_ACTIONS = [
  "enable",
  "disable",
  "transition",
  "quarantine",
  "recovery.initiate",
  "requalify",
  "reenter",
] as const;
export type ControlPlaneProtectedAction = (typeof CONTROL_PLANE_PROTECTED_ACTIONS)[number];

export const CONTROL_PLANE_ACTOR_KINDS = ["HUMAN", "SERVICE"] as const;
export type ControlPlaneActorKind = (typeof CONTROL_PLANE_ACTOR_KINDS)[number];

export type ControlPlaneAuthorityGrant = Readonly<{
  action: ControlPlaneProtectedAction;
  actorKind: ControlPlaneActorKind;
  scope: "GLOBAL" | "TENANT";
  tenantId?: string;
  canonicalModuleId: CanonicalModuleId;
  capabilityId: string;
}>;

export type ControlPlaneAuthoritySubject = Readonly<{
  subjectId: string;
  actorKind: ControlPlaneActorKind;
  grants: readonly ControlPlaneAuthorityGrant[];
}>;

export type ControlPlaneAuthorizationRequest = Readonly<{
  action: string;
  actorKind: ControlPlaneActorKind;
  scope: "GLOBAL" | "TENANT";
  tenantId?: string;
  canonicalModuleId: CanonicalModuleId;
  capabilityId: string;
}>;

export const CONTROL_PLANE_AUTHORIZATION_DENIALS = [
  "MISSING_AUTHORITY",
  "MALFORMED_REQUEST",
  "UNKNOWN_ACTION",
  "ACTOR_KIND_MISMATCH",
  "ACTION_NOT_GRANTED",
  "TENANT_MISMATCH",
  "SCOPE_MISMATCH",
  "MODULE_MISMATCH",
  "CAPABILITY_MISMATCH",
  "POLICY_UNAVAILABLE",
] as const;
export type ControlPlaneAuthorizationDenial =
  (typeof CONTROL_PLANE_AUTHORIZATION_DENIALS)[number];

export type ControlPlaneAuthorizationDecision =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; reason: ControlPlaneAuthorizationDenial }>;

export type ControlPlaneAuthorizationPolicy = Readonly<{ available: boolean }>;

export type ControlPlaneHealthMutationAuthorization = Readonly<{
  authority?: ControlPlaneAuthoritySubject | null;
  policy?: ControlPlaneAuthorizationPolicy;
}>;

export class ControlPlaneAuthorizationError extends Error {
  constructor(readonly reason: ControlPlaneAuthorizationDenial) {
    super(`Control Plane authorization denied: ${reason}.`);
    this.name = "ControlPlaneAuthorizationError";
  }
}

const CANONICAL_MODULE_ID = /^NRDC-MOD-\d{4}$/;
const CAPABILITY_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

const isActorKind = (value: unknown): value is ControlPlaneActorKind =>
  typeof value === "string"
  && (CONTROL_PLANE_ACTOR_KINDS as readonly string[]).includes(value);

const isProtectedAction = (value: unknown): value is ControlPlaneProtectedAction =>
  typeof value === "string"
  && (CONTROL_PLANE_PROTECTED_ACTIONS as readonly string[]).includes(value);

const validTarget = (value: Record<string, unknown>): boolean => {
  if (value.scope !== "GLOBAL" && value.scope !== "TENANT") return false;
  if (value.scope === "GLOBAL" && value.tenantId !== undefined) return false;
  if (value.scope === "TENANT" && (typeof value.tenantId !== "string" || !value.tenantId.trim())) {
    return false;
  }
  return typeof value.canonicalModuleId === "string"
    && CANONICAL_MODULE_ID.test(value.canonicalModuleId)
    && typeof value.capabilityId === "string"
    && CAPABILITY_ID.test(value.capabilityId);
};

const deny = (reason: ControlPlaneAuthorizationDenial): ControlPlaneAuthorizationDecision =>
  Object.freeze({ allowed: false, reason });

/** Freezes explicit grants; it does not expand roles, permissions, or wildcards. */
export function defineControlPlaneAuthoritySubject(
  input: ControlPlaneAuthoritySubject,
): ControlPlaneAuthoritySubject {
  if (!input.subjectId.trim() || !isActorKind(input.actorKind)) {
    throw new Error("Control Plane authority subject is invalid.");
  }
  const grants = input.grants.map((grant) => {
    if (!isProtectedAction(grant.action) || !isActorKind(grant.actorKind) || !validTarget(grant)) {
      throw new Error("Control Plane authority grant is invalid.");
    }
    return Object.freeze({ ...grant });
  });
  return Object.freeze({ ...input, grants: Object.freeze(grants) });
}

/** Pure, deterministic, fail-closed exact-grant evaluation. */
export function authorizeControlPlaneAction(
  authority: ControlPlaneAuthoritySubject | null | undefined,
  request: unknown,
  policy: ControlPlaneAuthorizationPolicy = Object.freeze({ available: true }),
): ControlPlaneAuthorizationDecision {
  if (!policy.available) return deny("POLICY_UNAVAILABLE");
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return deny("MALFORMED_REQUEST");
  }
  const target = request as Record<string, unknown>;
  if (!isActorKind(target.actorKind) || !validTarget(target) || typeof target.action !== "string") {
    return deny("MALFORMED_REQUEST");
  }
  if (!isProtectedAction(target.action)) return deny("UNKNOWN_ACTION");
  if (!authority || !authority.subjectId.trim() || !Array.isArray(authority.grants)) {
    return deny("MISSING_AUTHORITY");
  }
  if (authority.actorKind !== target.actorKind) return deny("ACTOR_KIND_MISMATCH");

  const actorGrants = authority.grants.filter((grant) => grant.actorKind === target.actorKind);
  if (actorGrants.length === 0) return deny("ACTOR_KIND_MISMATCH");
  const actionGrants = actorGrants.filter((grant) => grant.action === target.action);
  if (actionGrants.length === 0) return deny("ACTION_NOT_GRANTED");
  const scopeGrants = actionGrants.filter((grant) => grant.scope === target.scope);
  if (scopeGrants.length === 0) return deny("SCOPE_MISMATCH");
  const tenantGrants = scopeGrants.filter((grant) => grant.tenantId === target.tenantId);
  if (tenantGrants.length === 0) return deny("TENANT_MISMATCH");
  const moduleGrants = tenantGrants.filter(
    (grant) => grant.canonicalModuleId === target.canonicalModuleId,
  );
  if (moduleGrants.length === 0) return deny("MODULE_MISMATCH");
  if (!moduleGrants.some((grant) => grant.capabilityId === target.capabilityId)) {
    return deny("CAPABILITY_MISMATCH");
  }
  return Object.freeze({ allowed: true });
}
