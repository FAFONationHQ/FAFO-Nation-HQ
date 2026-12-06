import {
  type AuthenticationIdentityRepository,
} from "./authentication-identity";

import {
  tenantMembershipAuthority,
  type TenantMembershipRepository,
} from "./tenant-membership";

import {
  canonicalMemberId,
  memberAuthority,
  type MemberRepository,
} from "../domain/member";
import {
  canonicalTenantId,
  tenantAuthority,
  type TenantRepository,
} from "./tenant";

import {
  authorityEvidenceIdentifierIsValid,
} from "../domain/authority-evidence";

import { isPermission, type Permission } from "../domain/authorization";

import {
  validateVerifiedSessionEvidence,
  type SessionVerificationAuthority,
  type VerifiedSessionEvidence,
} from "./verified-session-evidence";

import {
  validateTenantPermissionEvidence,
  type TenantPermissionAuthority,
  type TenantPermissionEvidence,
} from "./tenant-permission-evidence";

import {
  evaluateExecutionEvidenceFreshness,
  type ExecutionFreshnessPolicy,
} from "./execution-evidence-freshness";

export type ExecutionEvidenceRequest = Readonly<{
  credential: unknown;
  tenantId: string;
  permission: Permission;
}>;

export type ExecutionEvidenceDependencies = Readonly<{
  sessionVerifier?: SessionVerificationAuthority;
  identities: Pick<AuthenticationIdentityRepository, "resolve">;
  members: Pick<MemberRepository, "read">;
  tenants: Pick<TenantRepository, "read">;
  memberships: Pick<TenantMembershipRepository, "read">;
  permissions?: TenantPermissionAuthority;
  freshnessPolicy?: ExecutionFreshnessPolicy;
}>;

export type ExecutionEvidenceCandidate = Readonly<{
  tenantId: string;
  memberId: string;
  identityId: string;
  membershipId: string;
  permission: Permission;
  session: VerifiedSessionEvidence;
  grant: TenantPermissionEvidence;
  evaluatedAt: string;
}>;

export type ExecutionEvidenceResolution =
  | Readonly<{
      status: "EVIDENCE_CANDIDATE";
      candidate: ExecutionEvidenceCandidate;
    }>
  | Readonly<{
      status:
        | "INVALID"
        | "DENIED"
        | "UNAVAILABLE"
        | "STALE";
    }>;

/**
 * Internal evidence composition.
 * Dependencies must eventually originate from trusted server composition.
 * A candidate is not an authorization subject or executable capability.
 */
export async function resolveExecutionEvidence(
  input: ExecutionEvidenceRequest,
  dependencies: ExecutionEvidenceDependencies,
): Promise<ExecutionEvidenceResolution> {
  const reject = (
    status: "INVALID" | "DENIED" | "UNAVAILABLE" | "STALE",
  ): ExecutionEvidenceResolution => Object.freeze({ status });

  let request: ExecutionEvidenceRequest;
  let deps: ExecutionEvidenceDependencies;

  try {
    request = Object.freeze({
      credential: input.credential,
      tenantId: canonicalTenantId(input.tenantId),
      permission: input.permission,
    });

    if (
      request.tenantId !== input.tenantId
      || !isPermission(request.permission)
    ) return reject("INVALID");

    deps = Object.freeze({
      sessionVerifier: dependencies.sessionVerifier,
      identities: dependencies.identities,
      members: dependencies.members,
      tenants: dependencies.tenants,
      memberships: dependencies.memberships,
      permissions: dependencies.permissions,
      freshnessPolicy: dependencies.freshnessPolicy
        ? Object.freeze({ ...dependencies.freshnessPolicy })
        : undefined,
    });
  } catch {
    return reject("INVALID");
  }

  if (!deps.freshnessPolicy) return reject("UNAVAILABLE");

  try {
    const sessionResult = await validateVerifiedSessionEvidence(
      request.credential,
      new Date().toISOString(),
      deps.sessionVerifier,
    );

    if (sessionResult.status !== "EVIDENCE_VALID") {
      return reject(sessionResult.status);
    }

    const session = sessionResult.evidence;

    const identity = structuredClone(
      await deps.identities.resolve(
        session.provider,
        session.providerSubject,
      ),
    );

    if (!identity.established) {
      return reject(
        identity.reason === "INVALID_MAPPING"
          ? "INVALID"
          : "DENIED",
      );
    }

    const memberId = canonicalMemberId(identity.memberId);
    const record = identity.identity;

    if (
      memberId !== identity.memberId
      || record.memberId !== memberId
      || record.status !== "ACTIVE"
      || record.provider !== session.provider
      || record.providerSubject !== session.providerSubject
      || !authorityEvidenceIdentifierIsValid(record.id)
      || record.revokedAt !== undefined
      || record.revocationReason !== undefined
    ) return reject("INVALID");

    const identityId = record.id;

    const memberRecord = structuredClone(
      await deps.members.read(memberId),
    );

    const member = memberAuthority(memberRecord);

    if (!member.satisfied) {
      return reject(
        member.reason === "INVALID_MEMBER"
          ? "INVALID"
          : "DENIED",
      );
    }

    if (
      !memberRecord
      || member.memberId !== memberId
      || memberRecord.suspensionEffectiveAt !== undefined
      || memberRecord.suspensionReason !== undefined
    ) return reject("INVALID");

    const tenantRecord = structuredClone(
      await deps.tenants.read(request.tenantId),
    );

    const tenant = tenantAuthority(tenantRecord);

    if (!tenant.satisfied) {
      return reject(
        tenant.reason === "INVALID_TENANT"
          ? "INVALID"
          : "DENIED",
      );
    }

    if (
      !tenantRecord
      || tenant.tenantId !== request.tenantId
      || tenantRecord.suspensionEffectiveAt !== undefined
      || tenantRecord.suspensionReason !== undefined
    ) return reject("INVALID");

    const membershipRecord = structuredClone(
      await deps.memberships.read(
        memberId,
        request.tenantId,
      ),
    );

    const membership = tenantMembershipAuthority(
      membershipRecord,
    );

    if (!membership.satisfied) {
      return reject(
        membership.reason === "INVALID_MEMBERSHIP"
          ? "INVALID"
          : "DENIED",
      );
    }

    if (
      !membershipRecord
      || membershipRecord.suspensionEffectiveAt !== undefined
      || membershipRecord.suspensionReason !== undefined
      || membership.memberId !== memberId
      || membership.tenantId !== request.tenantId
    ) return reject("INVALID");

    const grantResult = await validateTenantPermissionEvidence(
      {
        tenantId: request.tenantId,
        memberId,
        membershipId: membership.membershipId,
        permission: request.permission,
        evaluatedAt: new Date().toISOString(),
      },
      deps.permissions,
    );

    if (grantResult.status !== "EVIDENCE_VALID") {
      return reject(grantResult.status);
    }

    const evaluatedAt = new Date().toISOString();

    const freshness = evaluateExecutionEvidenceFreshness(
      session,
      grantResult.evidence,
      evaluatedAt,
      deps.freshnessPolicy,
    );

    if (freshness.status !== "FRESH") {
      return reject(
        freshness.status === "POLICY_UNAVAILABLE"
          ? "UNAVAILABLE"
          : freshness.status,
      );
    }

    const candidate: ExecutionEvidenceCandidate = Object.freeze({
      tenantId: request.tenantId,
      memberId,
      identityId,
      membershipId: membership.membershipId,
      permission: request.permission,
      session,
      grant: grantResult.evidence,
      evaluatedAt,
    });

    return Object.freeze({
      status: "EVIDENCE_CANDIDATE",
      candidate,
    });
  } catch {
    return reject("UNAVAILABLE");
  }
}