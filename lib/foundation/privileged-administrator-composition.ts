import { assessAdministratorProductionAcl } from "./administrator-production-acl";
import type { AdministratorProductionRole } from "./administrator-production-binding";
import {
  inspectAdministratorProductionTransaction,
} from "./administrator-production-guard";

import { awaitReceiptClock } from "./administrator-operation-webauthn";
import { PrismaClient, type Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { prepareAdministratorPermissionOperation } from "./administrator-permission-operation";
import {
  displayOwnerOperation,
  displayOwnerProof,
  runOwnerProtectedConfirmation,
} from "./administrator-owner-operator";

import { PrismaAuthenticationIdentityRepository } from "./prisma-authentication-identity-repository";
import { PrismaMemberRepository } from "./prisma-member-repository";
import { PrismaTenantRepository } from "./prisma-tenant-repository";
import { PrismaTenantMembershipRepository } from "./prisma-tenant-membership-repository";
import { PrismaTenantPermissionAuthority } from "./prisma-tenant-permission-authority";


import {
  deriveAdministratorContextSnapshot,
  restoreAdministratorContextSnapshot,
  matchesFreshAdministratorContext,
} from "./administrator-context-binding";

import {
  createAdministratorOperationChallenge,
} from "./administrator-operation-challenge";

import {
  evaluateAdministratorChallengeLifetime,
} from "./administrator-challenge-lifetime";

import {
  matchesAdministratorCredentialAnchor,
} from "./administrator-credential-integrity";

import {
  resolveAdministratorExecutionEvidence,
} from "./administrator-execution-evidence";

import {
  restrictedAdministratorExecutionPolicy,
} from "./restricted-administrator-policy";

import type {
  ExecutionEvidenceCandidate,
} from "./execution-identity-membership";

import {
  issueProtectedAdministratorProof,
  createAdministratorWebAuthnOptions,
  type ProtectedAdministratorAssertionContext,
  type CurrentAdministratorCredential,
} from "./administrator-operation-webauthn";

import type {
  ExecutionEvidenceDependencies,
} from "./execution-identity-membership";

import {
  createPrivilegedSessionVerificationAuthority,
  type PrivilegedAuthenticationPolicy,
  type PrivilegedSessionObservationAuthority,
} from "./privileged-session-verification";

import {
  InternalAdministratorPermissionTransactionOwner,
  type ProtectedAdministratorConnectionGuard,
} from "./administrator-permission-transaction-owner";

export type PrivilegedAdministratorDependencies = Omit<
  ExecutionEvidenceDependencies,
  "sessionVerifier"
>;

/**
 * Internal server composition boundary only.
 *
 * Ordinary session verification cannot replace privileged
 * factor verification within this composition.
 *
 * The observation authority and policies must originate
 * from independently trusted server configuration.
 *
 * Existing identity, membership, permission, transaction,
 * locking and freshness checks remain mandatory.
 *
 * No provider selection, bootstrap, public activation
 * or default production policy.
 */
export function createPrivilegedAdministratorTransactionOwner(
  client: PrismaClient,
  dependencies: PrivilegedAdministratorDependencies,
  observationAuthority?: PrivilegedSessionObservationAuthority,
  authenticationPolicy?: PrivilegedAuthenticationPolicy,
  connectionGuard?: ProtectedAdministratorConnectionGuard,
): InternalAdministratorPermissionTransactionOwner {
  return new InternalAdministratorPermissionTransactionOwner(
    client,
    Object.freeze({
      sessionVerifier:
        createPrivilegedSessionVerificationAuthority(
          observationAuthority,
          authenticationPolicy,
        ),
      identities: dependencies.identities,
      members: dependencies.members,
      tenants: dependencies.tenants,
      memberships: dependencies.memberships,
      permissions: dependencies.permissions,
      freshnessPolicy: dependencies.freshnessPolicy
        ? Object.freeze({ ...dependencies.freshnessPolicy })
        : undefined,
    }),
    connectionGuard,
  );
}

/**
 * Internal laboratory commissioning only.
 *
 * No environment-based automatic activation.
 * No public request admission or production deployment binding.
 * Credentials must originate from trusted server composition.
 */
export type ProtectedAdministratorClientConfiguration = Readonly<{
  mode: "DISABLED" | "ISOLATED_LAB";
  databaseUrl: string;
  databaseOid: string;
}>;

function protectedDiagnosticEnvironmentSafe(): boolean {
  return !Object.entries(process.env).some(([key, value]) =>
    Boolean(value)
    && /^(DEBUG|RUST_LOG|RUST_BACKTRACE|PRISMA_LOG.*|PRISMA_DEBUG.*|OTEL_.*|SENTRY_.*)$/i
      .test(key),
  );
}

/**
 * Reuse the existing privileged authority composition while
 * exposing only the protected proof-observation pathway.
 *
 * Connection admission is not proof authorization.
 * This initial connection-policy observation does not establish
 * immutable policy on every pooled connection.
 */
export async function createProtectedAdministratorService(
  configuration: ProtectedAdministratorClientConfiguration,
  dependencies: PrivilegedAdministratorDependencies,
  observationAuthority: PrivilegedSessionObservationAuthority,
  authenticationPolicy: PrivilegedAuthenticationPolicy,
) {
  let client: PrismaClient | undefined;

  try {
    const config = structuredClone(configuration);

    if (
      config.mode !== "ISOLATED_LAB"
      || !observationAuthority
      || !authenticationPolicy
      || !protectedDiagnosticEnvironmentSafe()
      || typeof config.databaseOid !== "string"
      || !/^\d+$/.test(config.databaseOid)
    ) {
      return null;
    }

    const admission = protectedRuntimeDatabaseUrl(
      config, "nrdc_d23_administrator",
    );

    if (!admission) return null;

    client = new PrismaClient({
      datasourceUrl: config.databaseUrl,
      log: [],
      errorFormat: "minimal",
    });

    const requireConnection = admission.requireConnection;

    await requireConnection(client);

    const dedicatedClient = client;

    const owner = createPrivilegedAdministratorTransactionOwner(
      dedicatedClient,
      dependencies,
      observationAuthority,
      authenticationPolicy,
      requireConnection,
    );

    let closed = false;
    let closing: Promise<boolean> | undefined;

    // The database client, historical owner and direct execution
    // method are deliberately excluded from the returned interface.

    return Object.freeze({
      async execute(
        operation: unknown,
        credential: unknown,
        handle: unknown,
      ) {
        if (closed || !protectedDiagnosticEnvironmentSafe()) {
          return Object.freeze({ status: "UNAVAILABLE" as const });
        }

        try {
          return await owner.executeObserved(
            operation,
            credential,
            handle,
          );
        } catch {
          return Object.freeze({
            status: "TRANSACTION_UNCONFIRMED" as const,
          });
        }
      },

      close(): Promise<boolean> {
        closed = true;

        closing ??= dedicatedClient.$disconnect().then(
          () => true,
          () => false,
        );

        return closing;
      },
    });
  } catch {
    if (client) {
      try {
        await client.$disconnect();
      } catch {
        // Do not expose adapter diagnostics or connection secrets.
      }
    }

    return null;
  }
}

type ProtectedRuntimeRole =
  | "nrdc_d23_administrator"
  | "nrdc_d23_issuer";

function protectedRuntimeDatabaseUrl(
  config: ProtectedAdministratorClientConfiguration,
  role: ProtectedRuntimeRole,
): Readonly<{ url: URL; requireConnection: ProtectedAdministratorConnectionGuard }> | null {
    const url = new URL(config.databaseUrl);

    if (
      url.protocol !== "postgresql:"
      || url.hostname !== "127.0.0.1"
      || url.port !== "60033"
      || url.username !== role
      || !url.password
      || url.hash
      || !/^\/nrdc_d37_[a-f0-9]{32}$/.test(url.pathname)
      || url.searchParams.get("schema") !== "public"
    ) {
      return null;
    }

    // Reject arbitrary connection options and duplicate keys.
    // In particular, no caller-selected diagnostic overrides.

    for (const [key, value] of url.searchParams.entries()) {
      if (url.searchParams.getAll(key).length !== 1) {
        return null;
      }

      switch (key) {
        case "schema":
          if (value !== "public") return null;
          break;
        case "connection_limit":
          if (!/^[1-4]$/.test(value)) return null;
          break;
        case "connect_timeout":
        case "pool_timeout":
          if (!/^[1-5]$/.test(value)) return null;
          break;
        default:
          return null;
      }
    }

  const requireConnection: ProtectedAdministratorConnectionGuard = async (connection) => {
        if (!protectedDiagnosticEnvironmentSafe()) {
          throw new Error("PROTECTED_CLIENT_ADMISSION_REJECTED");
        }

        const rows = await connection.$queryRaw<{
          role: string;
          session: string;
          database: string;
          oid: string;
          host: string;
          port: number;
          restricted: boolean;
          protected_rpc: boolean;
          no_direct_authority: boolean;
          settings_ok: boolean;
        }[]>`
          SELECT
            current_user::text AS role,
            session_user::text AS session,
            current_database()::text AS database,
            host(inet_server_addr()) AS host,
            inet_server_port() AS port,
            (
              SELECT oid::text
              FROM pg_catalog.pg_database
              WHERE datname = current_database()
            ) AS oid,
            (
              SELECT
                r.rolcanlogin
                AND NOT r.rolsuper
                AND NOT r.rolcreatedb
                AND NOT r.rolcreaterole
                AND NOT r.rolreplication
                AND NOT r.rolbypassrls
                AND NOT r.rolinherit
                AND NOT EXISTS (
                  SELECT 1
                  FROM pg_catalog.pg_auth_members m
                  WHERE m.member = r.oid
                )
              FROM pg_catalog.pg_roles r
              WHERE r.rolname = current_user
            ) AS restricted,
            (
              CASE
              WHEN current_user = 'nrdc_d23_issuer' THEN
                has_function_privilege(
                  current_user,
                  'public.persist_administrator_operation_proof(text,text,text,bigint,bigint,text,text,timestamptz,timestamptz)',
                  'EXECUTE'
                )
                AND NOT has_function_privilege(
                  current_user,
                  'public.observe_administrator_execution_proof(text,text,text,text)',
                  'EXECUTE'
                )
                AND NOT has_function_privilege(
                  current_user,
                  'public.execute_administrator_operation_proof(text,text,text,text)',
                  'EXECUTE'
                )
              ELSE
has_function_privilege(
                current_user,
                'public.observe_administrator_execution_proof(text,text,text,text)',
                'EXECUTE'
              )
              AND has_function_privilege(
                current_user,
                'public.execute_administrator_operation_proof(text,text,text,text)',
                'EXECUTE'
              )
              AND NOT has_function_privilege(
                current_user,
                'public.persist_administrator_operation_proof(text,text,text,bigint,bigint,text,text,timestamptz,timestamptz)',
                'EXECUTE'
              )
            END
          ) AS protected_rpc,
            (
              NOT has_table_privilege(
                current_user,
                'public."AdministratorOperationProof"',
                'SELECT'
              )
              AND NOT has_table_privilege(
                current_user,
                'public."AdministratorOperationProof"',
                'UPDATE'
              )
              AND NOT has_table_privilege(
                current_user,
                'public."TenantPermissionGrant"',
                'INSERT'
              )
              AND NOT has_table_privilege(
                current_user,
                'public."TenantPermissionGrant"',
                'UPDATE'
              )
            AND (
              current_user <> 'nrdc_d23_issuer'
              OR NOT EXISTS (
                SELECT 1
                FROM (
                  VALUES
                    ('public."AdministratorCredentialAnchor"'),
                    ('public."AdministratorOperationChallenge"'),
                    ('public."AdministratorOperationProof"'),
                    ('public."TenantPermissionGrant"'),
                    ('public."TenantPermissionGrantEvent"')
                ) AS protected_table(name)
                WHERE has_any_column_privilege(
                  current_user, protected_table.name, 'SELECT,INSERT,UPDATE'
                )
                OR has_table_privilege(
                  current_user, protected_table.name, 'DELETE,TRUNCATE'
                )
              )
            )
          ) AS no_direct_authority,
            (
              SELECT count(*) = 9
              FROM (
                VALUES
                  ('log_statement', 'none'),
                  ('log_parameter_max_length', '0'),
                  ('log_parameter_max_length_on_error', '0'),
                  ('log_min_duration_statement', '-1'),
                  ('log_min_duration_sample', '-1'),
                  ('log_transaction_sample_rate', '0'),
                  ('log_duration', 'off'),
                  ('log_error_verbosity', 'terse'),
                  ('log_min_error_statement', 'panic')
              ) expected(name, setting)
              JOIN pg_catalog.pg_settings actual
                ON actual.name = expected.name
               AND actual.setting = expected.setting
            ) AS settings_ok
        `;

        const row = rows.length === 1 ? rows[0] : null;

        if (
          !row
          || row.role !== role
          || row.session !== row.role
          || row.database !== url.pathname.slice(1)
          || row.oid !== config.databaseOid
          || row.host !== "127.0.0.1"
          || row.port !== 60033
          || row.restricted !== true
          || row.protected_rpc !== true
          || row.no_direct_authority !== true
          || row.settings_ok !== true
        ) {
          throw new Error("PROTECTED_CLIENT_ADMISSION_REJECTED");
        }
        if (!protectedDiagnosticEnvironmentSafe()) {
          throw new Error("PROTECTED_CLIENT_ADMISSION_REJECTED");
        }
      };
  return Object.freeze({ url, requireConnection });
}

/**
 * Laboratory-only independent authorization issuer.
 *
 * Trusted internal callers must establish challenge provenance,
 * current credential integrity and genuine provider evidence.
 * This facade never exposes a generic proof-persistence callback.
 * Production activation and live provider composition are separate.
 */
async function openProtectedAdministratorIssuerService(
  configuration: ProtectedAdministratorClientConfiguration,
) {
  let client: PrismaClient | undefined;

  try {
    const config = structuredClone(configuration);

    if (
      config.mode !== "ISOLATED_LAB"
      || !protectedDiagnosticEnvironmentSafe()
      || typeof config.databaseOid !== "string"
      || !/^\d+$/.test(config.databaseOid)
    ) {
      return null;
    }

    const admission = protectedRuntimeDatabaseUrl(
      config, "nrdc_d23_issuer",
    );

    if (!admission) return null;

    client = new PrismaClient({
      datasourceUrl: config.databaseUrl,
      log: [],
      errorFormat: "minimal",
    });

    const dedicatedClient = client;

    const requireConnection = admission.requireConnection;

    await requireConnection(dedicatedClient);

    let closed = false;
    let closing: Promise<boolean> | undefined;

    const persist: Parameters<typeof issueProtectedAdministratorProof>[4] =
      async (request) => {
        if (closed || !protectedDiagnosticEnvironmentSafe()) {
          throw new Error("ISSUER_UNAVAILABLE");
        }

        const snapshot = structuredClone(request);
        const deadline = Date.parse(snapshot.freshUntil);
        const startWall = Date.now();
        const startMonotonic = performance.now();

        const initialBudget = Math.min(
          15000, deadline - startWall - 1000,
        );

        if (
          !Number.isFinite(initialBudget)
          || initialBudget < 3
        ) {
          throw new Error("ISSUER_DEADLINE_UNAVAILABLE");
        }

        const remaining = () => {
          const wall = Date.now();
          const elapsed = performance.now() - startMonotonic;

          const budget = Math.floor(Math.min(
            initialBudget - Math.max(
              wall - startWall, elapsed,
            ),
            deadline - wall - 1000,
          ));

          if (
            closed
            || !protectedDiagnosticEnvironmentSafe()
            || wall < startWall
            || !Number.isFinite(elapsed)
            || elapsed < 0
            || !Number.isFinite(budget)
            || budget < 1
          ) {
            throw new Error("ISSUER_DEADLINE_UNAVAILABLE");
          }

          return budget;
        };

        const maxWait = Math.min(
          1000, Math.floor(initialBudget / 3),
        );

        const receipt = await dedicatedClient.$transaction(
          async (tx) => {
            const available = remaining();
            const timeout = `${available}ms`;

            await tx.$queryRaw`
              SELECT
                pg_catalog.set_config(
                  'transaction_timeout', ${timeout}, true
                ),
                pg_catalog.set_config(
                  'statement_timeout', ${timeout}, true
                ),
                pg_catalog.set_config(
                  'lock_timeout', ${timeout}, true
                ),
                pg_catalog.set_config(
                  'synchronous_commit', 'on', true
                )
            `;

            // No secret digest or authorization binding is
            // transmitted before this exact connection is admitted.

            await requireConnection(tx);
            remaining();

            const rows = await tx.$queryRaw<{
              proofId: string;
              issuedAt: Date;
              expiresAt: Date;
            }[]>`
              SELECT *
              FROM public.persist_administrator_operation_proof(
                ${snapshot.challenge}::text,
                ${snapshot.operationFingerprint}::text,
                ${snapshot.contextFingerprint}::text,
                ${BigInt(snapshot.previousCounter)}::bigint,
                ${BigInt(snapshot.newCounter)}::bigint,
                ${snapshot.proofId}::text,
                ${snapshot.secretDigest}::text,
                ${new Date(snapshot.verifiedAt)}::timestamptz,
                ${new Date(snapshot.freshUntil)}::timestamptz
              )
            `;

            const row = rows.length === 1 ? rows[0] : null;

            if (
              !row
              || Object.keys(row).sort().join(",")
                !== "expiresAt,issuedAt,proofId"
              || row.proofId !== snapshot.proofId
              || !(row.issuedAt instanceof Date)
              || !(row.expiresAt instanceof Date)
              || !Number.isFinite(row.issuedAt.getTime())
              || !Number.isFinite(row.expiresAt.getTime())
              || row.issuedAt.getTime() < Date.parse(
                snapshot.verifiedAt,
              )
              || row.expiresAt.getTime() <= row.issuedAt.getTime()
              || row.expiresAt.getTime() > deadline
              || row.expiresAt.getTime()
                > row.issuedAt.getTime() + 30000
            ) {
              throw new Error("ISSUER_RECEIPT_REJECTED");
            }

            remaining();

            return Object.freeze({
              proofId: row.proofId,
              issuedAt: row.issuedAt.toISOString(),
              expiresAt: row.expiresAt.toISOString(),
            });
          },
          {
            isolationLevel: "Serializable",
            maxWait,
            timeout: initialBudget - maxWait,
          },
        );

        // A transaction callback returning a row is not sufficient.
        // Prisma must first confirm completion of the transaction.
        // Uncertain or late persistence is never retried automatically.

        remaining();

        return receipt;
      };

    async function withConnection<T>(
      work: (tx: Prisma.TransactionClient) => Promise<T>,
    ): Promise<T> {
      if (closed || !protectedDiagnosticEnvironmentSafe()) {
        throw new Error("ISSUER_UNAVAILABLE");
      }

      const value = await dedicatedClient.$transaction(
        async (tx) => {
          await requireConnection(tx);

          const admissionRows = await tx.$queryRaw<{
            admitted: boolean;
          }[]>`
            SELECT bool_and(
              has_function_privilege(
                current_user,signature,'EXECUTE'
              )
              AND NOT has_function_privilege(
                'nrdc_d23_administrator',signature,'EXECUTE'
              )
              AND NOT has_function_privilege(
                'nrdc_d23_founder',signature,'EXECUTE'
              )
            ) AS admitted
            FROM (
              VALUES
                ('public.read_protected_administrator_credential(text,text,text,text)'),
                ('public.create_protected_administrator_challenge(jsonb)'),
                ('public.read_protected_administrator_challenge(text,text,text,text,text)')
            ) AS functions(signature)
          `;

          if (
            admissionRows.length !== 1
            || admissionRows[0].admitted !== true
            || closed
            || !protectedDiagnosticEnvironmentSafe()
          ) {
            throw new Error("ISSUER_AUTHORITY_UNAVAILABLE");
          }

          await tx.$queryRaw`
            SELECT pg_catalog.set_config(
              'synchronous_commit','on',true
            )
          `;

          return work(tx);
        },
        {
          isolationLevel: "Serializable",
          maxWait: 1000,
          timeout: 3000,
        },
      );

      if (closed || !protectedDiagnosticEnvironmentSafe()) {
        throw new Error("ISSUER_UNAVAILABLE");
      }

      return value;
    }

    return Object.freeze({
      withConnection,

      async issue(
        supplied: Parameters<typeof issueProtectedAdministratorProof>[0],
        currentCredential: Parameters<typeof issueProtectedAdministratorProof>[1],
        response: Parameters<typeof issueProtectedAdministratorProof>[2],
        resolveFreshEvidence: Parameters<typeof issueProtectedAdministratorProof>[3],
      ) {
        if (closed || !protectedDiagnosticEnvironmentSafe()) {
          return null;
        }

        try {
          return await issueProtectedAdministratorProof(
            supplied,
            currentCredential,
            response,
            resolveFreshEvidence,
            persist,
          );
        } catch {
          return null;
        }
      },

      close(): Promise<boolean> {
        closed = true;

        closing ??= dedicatedClient.$disconnect().then(
          () => true,
          () => false,
        );

        return closing;
      },
    });
  } catch {
    if (client) {
      try {
        await client.$disconnect();
      } catch {
        // Never expose connection diagnostics.
      }
    }

    return null;
  }
}

/**
 * Historical internal laboratory interface.
 * Not a trusted request interface or production activation.
 */
export async function createProtectedAdministratorIssuerService(
  configuration: ProtectedAdministratorClientConfiguration,
) {
  const core = await openProtectedAdministratorIssuerService(
    configuration,
  );

  if (!core) return null;

  return Object.freeze({
    issue: core.issue,
    close: core.close,
  });
}

type ProtectedCredentialRead = Readonly<{
  anchor: CurrentAdministratorCredential["anchor"];
  credential: Omit<
    CurrentAdministratorCredential["credential"],
    "publicKey"
  > & Readonly<{ publicKeyHex: string }>;
  trustedCounter: number;
}>;

function exactKeys(
  value: unknown,
  keys: readonly string[],
): boolean {
  return typeof value === "object"
    && value !== null
    && !Array.isArray(value)
    && Object.keys(value).sort().join(",")
      === [...keys].sort().join(",");
}

/**
 * Trusted internal request composition.
 *
 * Dependencies are established at server composition time.
 * Request callers cannot supply authority evidence, retained
 * challenge metadata, keys, counters or verification callbacks.
 *
 * No public route, production configuration or activation.
 */
export async function createTrustedProtectedAdministratorIssuerService(
  configuration: ProtectedAdministratorClientConfiguration,
  dependencies: PrivilegedAdministratorDependencies,
  observationAuthority: PrivilegedSessionObservationAuthority,
  authenticationPolicy: PrivilegedAuthenticationPolicy,
) {
  const suppliedPolicy = dependencies?.freshnessPolicy;

  const validLimit = (value: number, ceiling: number) =>
    Number.isSafeInteger(value)
    && value > 0
    && value <= ceiling;

  if (
    !observationAuthority
    || !authenticationPolicy
    || !suppliedPolicy
    || !validLimit(
      authenticationPolicy.maximumFirstFactorAgeMs, 300000,
    )
    || !validLimit(
      authenticationPolicy.maximumSecondFactorAgeMs, 120000,
    )
    || !validLimit(
      suppliedPolicy.maximumAuthenticationAgeMs,
      restrictedAdministratorExecutionPolicy.maximumAuthenticationAgeMs,
    )
    || !validLimit(
      suppliedPolicy.maximumSessionVerificationAgeMs,
      restrictedAdministratorExecutionPolicy.maximumSessionVerificationAgeMs,
    )
    || !validLimit(
      suppliedPolicy.maximumPermissionEvaluationAgeMs,
      restrictedAdministratorExecutionPolicy.maximumPermissionEvaluationAgeMs,
    )
  ) return null;

  const deps: ExecutionEvidenceDependencies = Object.freeze({
    sessionVerifier:
      createPrivilegedSessionVerificationAuthority(
        observationAuthority,
        Object.freeze({ ...authenticationPolicy }),
      ),
    identities: dependencies.identities,
    members: dependencies.members,
    tenants: dependencies.tenants,
    memberships: dependencies.memberships,
    permissions: dependencies.permissions,
    freshnessPolicy: Object.freeze({ ...suppliedPolicy }),
  });

  const core = await openProtectedAdministratorIssuerService(
    configuration,
  );

  if (!core) return null;

  let closed = false;

  function requireOpen(): void {
    if (closed || !protectedDiagnosticEnvironmentSafe()) {
      throw new Error("TRUSTED_ISSUER_UNAVAILABLE");
    }
  }

  const resolve = async (
    operation: unknown,
    credential: unknown,
  ) => {
    requireOpen();

    const result = await resolveAdministratorExecutionEvidence(
      operation, credential, deps,
    );

    requireOpen();

    if (result.status !== "ADMINISTRATOR_EVIDENCE_CANDIDATE") {
      throw new Error("TRUSTED_AUTHORITY_UNAVAILABLE");
    }

    return structuredClone(result);
  };

  const readCredential = async (
    administrator: ExecutionEvidenceCandidate,
    credentialId: string,
  ): Promise<CurrentAdministratorCredential> => {
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(credentialId)) {
      throw new Error("CREDENTIAL_SELECTOR_INVALID");
    }

    const row = await core.withConnection(async (tx) => {
      const rows = await tx.$queryRaw<{
        receipt: ProtectedCredentialRead | null;
      }[]>`
        SELECT public.read_protected_administrator_credential(
          ${administrator.identityId}::text,
          ${administrator.memberId}::text,
          ${administrator.membershipId}::text,
          ${credentialId}::text
        ) AS receipt
      `;

      return rows.length === 1 ? rows[0].receipt : null;
    });

    if (
      !row
      || !exactKeys(row, ["anchor","credential","trustedCounter"])
      || !exactKeys(row.anchor, [
        "tenantId","identityId","memberId","membershipId",
        "credentialId","publicKeySha256","version","revokedAt",
      ])
      || !exactKeys(row.credential, [
        "tenantId","identityId","memberId","membershipId",
        "id","publicKeyHex","revokedAt",
      ])
      || typeof row.credential.publicKeyHex !== "string"
      || !/^(?:[a-f0-9]{2}){1,8192}$/.test(
        row.credential.publicKeyHex,
      )
      || !Number.isSafeInteger(row.trustedCounter)
      || row.trustedCounter < 0
      || row.trustedCounter > 4294967295
      || Object.is(row.trustedCounter, -0)
      || row.anchor.version !== 0
      || row.anchor.credentialId !== credentialId
    ) {
      throw new Error("CREDENTIAL_READ_REJECTED");
    }

    const { publicKeyHex, ...credential } = row.credential;

    const observed: CurrentAdministratorCredential = {
      anchor: row.anchor,
      credential: {
        ...credential,
        publicKey: new Uint8Array(
          Buffer.from(publicKeyHex,"hex"),
        ),
      },
      trustedCounter: row.trustedCounter,
    };

    if (!matchesAdministratorCredentialAnchor(
      administrator,
      observed.anchor,
      observed.credential,
    )) {
      throw new Error("INDEPENDENT_CREDENTIAL_MISMATCH");
    }

    return structuredClone(observed);
  };

  return Object.freeze({
    async begin(
      suppliedOperation: unknown,
      credential: unknown,
      credentialId: unknown,
    ) {
      try {
        requireOpen();

        if (typeof credentialId !== "string") return null;

        const supplied = structuredClone(suppliedOperation);
        const authentication = structuredClone(credential);

        const { operation, administrator } = await resolve(
          supplied,authentication,
        );

        const current = await readCredential(
          administrator,credentialId,
        );

        const retained = deriveAdministratorContextSnapshot(
          operation,administrator,
        );

        const binding = createAdministratorOperationChallenge(
          operation,
          administrator,
          current.anchor,
          current.credential,
        );

        const options = await createAdministratorWebAuthnOptions({
          operation,
          administrator,
          ...current,
          binding,
        });

        const request = {
          challenge: binding.challenge,
          nonce: binding.nonce,
          tenantId: administrator.tenantId,
          identityId: administrator.identityId,
          memberId: administrator.memberId,
          membershipId: administrator.membershipId,
          credentialId: current.anchor.credentialId,
          credentialAnchorVersion: current.anchor.version,
          publicKeySha256: current.anchor.publicKeySha256,
          trustedCounter: current.trustedCounter,
          sessionId: administrator.session.sessionId,
          administratorGrantId: administrator.grant.grantId,
          administratorGrantVersion: administrator.grant.grantVersion,
          operationFingerprint: retained.operationFingerprint,
          contextFingerprint: retained.contextFingerprint,
          policyVersion: binding.policyVersion,
          evidenceEvaluatedAt: administrator.evaluatedAt,
          sessionAuthenticatedAt: administrator.session.authenticatedAt,
          sessionVerifiedAt: administrator.session.verifiedAt,
          sessionEvaluatedAt: administrator.session.binding.evaluatedAt,
          sessionFreshUntil: administrator.session.freshUntil,
          permissionEffectiveAt: administrator.grant.effectiveAt,
          permissionEvaluatedAt: administrator.grant.binding.evaluatedAt,
          permissionFreshUntil: administrator.grant.freshUntil,
          operationCanonical: retained.operationCanonical,
          contextCanonical: retained.contextCanonical,
        };

        const receipt = await core.withConnection(async (tx) => {
          const beforeChallengePersistence = Date.now();
          const rows = await tx.$queryRaw<{
            receipt: {
              challenge: string;
              issuedAt: string;
              expiresAt: string;
            } | null;
          }[]>`
            SELECT public.create_protected_administrator_challenge(
              ${JSON.stringify(request)}::jsonb
            ) AS receipt
          `;

          const result =
            rows.length === 1 ? rows[0].receipt : null;

          if (
            result &&
            typeof result.issuedAt === "string" &&
            typeof result.expiresAt === "string" &&
            Number.isFinite(Date.parse(result.issuedAt)) &&
            Number.isFinite(Date.parse(result.expiresAt)) &&
            new Date(Date.parse(result.issuedAt)).toISOString() === result.issuedAt &&
            new Date(Date.parse(result.expiresAt)).toISOString() === result.expiresAt
          ) {
            const discrepancy = Date.parse(result.issuedAt) - Date.now();

            if (discrepancy > 0) {
              console.log("CHALLENGE RECEIPT CLOCK AHEAD MS: " + discrepancy);

              await awaitReceiptClock(
                Date.parse(result.issuedAt),
                beforeChallengePersistence,
                Date.parse(result.expiresAt),
              );

              console.log("CHALLENGE RECEIPT CLOCK CONVERGENCE: PASS");
            }
          }

if (
            !result
            || !exactKeys(result, [
              "challenge","issuedAt","expiresAt",
            ])
            || result.challenge !== binding.challenge
            || evaluateAdministratorChallengeLifetime(
              administrator,
              {
                issuedAt: result.issuedAt,
                expiresAt: result.expiresAt,
              },
              new Date().toISOString(),
            ) !== "FRESH"
          ) {
            throw new Error("CHALLENGE_RECEIPT_REJECTED");
          }

          return result;
        });

        requireOpen();

        const remaining =
          Date.parse(receipt.expiresAt) - Date.now();

        if (!Number.isFinite(remaining) || remaining <= 0) {
          return null;
        }

        return Object.freeze({
          options: Object.freeze({
            ...options,
            timeout: Math.min(
              options.timeout ?? remaining,
              remaining,
            ),
          }),
          expiresAt: receipt.expiresAt,
        });

      } catch {
        return null;
      }
    },

    async issue(
      suppliedOperation: unknown,
      credential: unknown,
      challenge: unknown,
      suppliedResponse: unknown,
    ) {
      try {
        requireOpen();

        if (
          typeof challenge !== "string"
          || !/^[A-Za-z0-9_-]{43}$/.test(challenge)
        ) return null;

        const supplied = structuredClone(suppliedOperation);
        const authentication = structuredClone(credential);
        const response = structuredClone(suppliedResponse);

        const { operation, administrator } = await resolve(
          supplied,authentication,
        );

        const context = await core.withConnection(async (tx) => {
          const rows = await tx.$queryRaw<{
            receipt: ProtectedAdministratorAssertionContext | null;
          }[]>`
            SELECT public.read_protected_administrator_challenge(
              ${challenge}::text,
              ${administrator.identityId}::text,
              ${administrator.memberId}::text,
              ${administrator.membershipId}::text,
              ${administrator.session.sessionId}::text
            ) AS receipt
          `;

          return rows.length === 1
            ? rows[0].receipt : null;
        });

        if (
          !context
          || !exactKeys(context, [
            "retained","binding","lifetime",
            "consumedAt","trustedCounter",
          ])
          || context.consumedAt !== null
          || context.binding.challenge !== challenge
        ) return null;

        const original = restoreAdministratorContextSnapshot(
          context.retained,
        );

        if (
          !isDeepStrictEqual(original.operation,operation)
          || !matchesFreshAdministratorContext(
            context.retained,
            administrator,
            new Date().toISOString(),
          )
          || evaluateAdministratorChallengeLifetime(
            original.administrator,
            context.lifetime,
            new Date().toISOString(),
          ) !== "FRESH"
        ) return null;

        const current = await readCredential(
          administrator,
          context.binding.credentialId,
        );

        // The resolver is owned by this composition, not
        // provided by the request caller. Re-observe both
        // authentication authority and independent credential
        // state after genuine assertion verification.

        return await core.issue(
          context,
          current,
          response,
          async () => {
            const fresh = await resolve(
              operation,authentication,
            );

            const observed = await readCredential(
              fresh.administrator,
              current.anchor.credentialId,
            );

            if (!isDeepStrictEqual(current,observed)) {
              return null;
            }

            requireOpen();

            return fresh.administrator;
          },
        );

      } catch {
        return null;
      }
    },

    close(): Promise<boolean> {
      closed = true;
      return core.close();
    },
  });
}

/**
 * Private server-side administrative runtime.
 *
 * Reuses the independently protected issuer, administrator
 * execution service and five authoritative repositories.
 *
 * This integration retains isolated laboratory admission.
 * It does not establish production deployment authority.
 * No request caller supplies configuration or evidence.
 */
export type PrivateAdministratorRuntimeConfiguration = Readonly<{
  mode: "DISABLED" | "ISOLATED_LAB";
  readerDatabaseUrl: string;
  issuerDatabaseUrl: string;
  administratorDatabaseUrl: string;
  databaseOid: string;
}>;

export async function createPrivateAdministratorRuntime(
  supplied?: PrivateAdministratorRuntimeConfiguration,
  observationAuthority?: PrivilegedSessionObservationAuthority,
) {
  let reader: PrismaClient | undefined;
  let issuer:
    Awaited<ReturnType<typeof createTrustedProtectedAdministratorIssuerService>>
    | undefined;
  let administrator:
    Awaited<ReturnType<typeof createProtectedAdministratorService>>
    | undefined;

  let retained = false;

  try {
    if (
      !supplied
      || supplied.mode !== "ISOLATED_LAB"
      || !observationAuthority
      || !protectedDiagnosticEnvironmentSafe()
      || typeof supplied.databaseOid !== "string"
      || !/^\d+$/.test(supplied.databaseOid)
    ) return null;

    const config = Object.freeze({ ...supplied });

    const readerUrl = new URL(config.readerDatabaseUrl);
    const issuerUrl = new URL(config.issuerDatabaseUrl);
    const administratorUrl = new URL(
      config.administratorDatabaseUrl,
    );

    if (
      readerUrl.protocol !== "postgresql:"
      || readerUrl.hostname !== "127.0.0.1"
      || readerUrl.port !== "60033"
      || readerUrl.username !== "nrdc_d48_authority_reader"
      || !readerUrl.password
      || readerUrl.hash
      || !/^\/nrdc_d37_[a-f0-9]{32}$/.test(readerUrl.pathname)
      || readerUrl.searchParams.get("schema") !== "public"
      || issuerUrl.pathname !== readerUrl.pathname
      || administratorUrl.pathname !== readerUrl.pathname
    ) return null;

    const issuerConfig: ProtectedAdministratorClientConfiguration = {
      mode: "ISOLATED_LAB",
      databaseUrl: config.issuerDatabaseUrl,
      databaseOid: config.databaseOid,
    };

    const administratorConfig: ProtectedAdministratorClientConfiguration = {
      mode: "ISOLATED_LAB",
      databaseUrl: config.administratorDatabaseUrl,
      databaseOid: config.databaseOid,
    };

    // Reuse existing issuer and execution admission rules.
    // Reject substituted connections before opening a client.
    if (
      !protectedRuntimeDatabaseUrl(
        issuerConfig, "nrdc_d23_issuer",
      )
      || !protectedRuntimeDatabaseUrl(
        administratorConfig, "nrdc_d23_administrator",
      )
    ) return null;

    for (const [key,value] of readerUrl.searchParams.entries()) {
      if (readerUrl.searchParams.getAll(key).length !== 1) {
        return null;
      }

      switch (key) {
        case "schema":
          if (value !== "public") return null;
          break;
        case "connection_limit":
          if (!/^[1-4]$/.test(value)) return null;
          break;
        case "connect_timeout":
        case "pool_timeout":
          if (!/^[1-5]$/.test(value)) return null;
          break;
        default:
          return null;
      }
    }

    reader = new PrismaClient({
      datasourceUrl: config.readerDatabaseUrl,
      log: [],
      errorFormat: "minimal",
    });

    const admission = await reader.$queryRaw<{
      role: string;
      session: string;
      database: string;
      oid: string;
      host: string;
      port: number;
      restricted: boolean;
      read_only: boolean;
      no_schema_create: boolean;
      no_protected_access: boolean;
      no_protected_rpc: boolean;
      no_authority_mutation: boolean;
      row_policies_enabled: boolean;
    }[]>`
      SELECT
        current_user::text AS role,
        session_user::text AS session,
        current_database()::text AS database,
        (
          SELECT oid::text
          FROM pg_catalog.pg_database
          WHERE datname = current_database()
        ) AS oid,
        host(inet_server_addr()) AS host,
        inet_server_port() AS port,
        (
          SELECT r.rolcanlogin
            AND NOT r.rolsuper
            AND NOT r.rolcreatedb
            AND NOT r.rolcreaterole
            AND NOT r.rolreplication
            AND NOT r.rolinherit
            AND NOT r.rolbypassrls
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_auth_members m
              WHERE m.member = r.oid
            )
          FROM pg_catalog.pg_roles r
          WHERE r.rolname = current_user
        ) AS restricted,
        current_setting('default_transaction_read_only')
          = 'on' AS read_only,
        NOT has_schema_privilege(
          current_user,'public','CREATE'
        ) AS no_schema_create,
        NOT EXISTS (
          SELECT 1
          FROM (
            VALUES
              ('public."AdministratorCredentialAnchor"'),
              ('public."AdministratorOperationChallenge"'),
              ('public."AdministratorOperationProof"')
          ) AS protected_table(name)
          WHERE has_any_column_privilege(
            current_user,name,'SELECT,INSERT,UPDATE,REFERENCES'
          )
          OR has_table_privilege(
            current_user,name,'DELETE,TRUNCATE,TRIGGER'
          )
        ) AS no_protected_access,
        NOT EXISTS (
          SELECT 1
          FROM (
            VALUES
              ('public.persist_administrator_operation_proof(text,text,text,bigint,bigint,text,text,timestamptz,timestamptz)'),
              ('public.execute_administrator_operation_proof(text,text,text,text)'),
              ('public.observe_administrator_execution_proof(text,text,text,text)'),
              ('public.read_protected_administrator_credential(text,text,text,text)'),
              ('public.create_protected_administrator_challenge(jsonb)'),
              ('public.read_protected_administrator_challenge(text,text,text,text,text)')
          ) AS protected_function(signature)
          WHERE has_function_privilege(
            current_user,signature,'EXECUTE'
          )
        ) AS no_protected_rpc,
        NOT EXISTS (
          SELECT 1
          FROM (
            VALUES
              ('public."AuthenticationIdentity"'),
              ('public."User"'),
              ('public."Tenant"'),
              ('public."TenantMembership"'),
              ('public."TenantPermissionGrant"'),
              ('public."TenantPermissionGrantEvent"')
          ) AS authority_table(name)
          WHERE has_any_column_privilege(
            current_user,name,'INSERT,UPDATE,REFERENCES'
          )
          OR has_table_privilege(
            current_user,name,'DELETE,TRUNCATE,TRIGGER'
          )
        ) AS no_authority_mutation,
        (
          SELECT count(*) = 6
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n
            ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relrowsecurity
            AND c.relname IN (
              'AuthenticationIdentity','User','Tenant',
              'TenantMembership','TenantPermissionGrant',
              'TenantPermissionGrantEvent'
            )
        ) AS row_policies_enabled
    `;

    const row = admission.length === 1
      ? admission[0] : null;

    if (
      !row
      || row.role !== "nrdc_d48_authority_reader"
      || row.session !== row.role
      || row.database !== readerUrl.pathname.slice(1)
      || row.oid !== config.databaseOid
      || row.host !== "127.0.0.1"
      || row.port !== 60033
      || row.restricted !== true
      || row.read_only !== true
      || row.no_schema_create !== true
      || row.no_protected_access !== true
      || row.no_protected_rpc !== true
      || row.no_authority_mutation !== true
      || row.row_policies_enabled !== true
    ) return null;

    const dependencies: PrivilegedAdministratorDependencies =
      Object.freeze({
        identities: new PrismaAuthenticationIdentityRepository(reader),
        members: new PrismaMemberRepository(reader),
        tenants: new PrismaTenantRepository(reader),
        memberships: new PrismaTenantMembershipRepository(reader),
        permissions: new PrismaTenantPermissionAuthority(reader,{
          authorityId: "nrdc-private-permission-authority",
          authorityVersion: 1,
          maximumEvidenceAgeMs: 30000,
        }),
        freshnessPolicy: restrictedAdministratorExecutionPolicy,
      });

    const authenticationPolicy: PrivilegedAuthenticationPolicy =
      Object.freeze({
        maximumFirstFactorAgeMs: 300000,
        maximumSecondFactorAgeMs: 120000,
      });

    issuer = await createTrustedProtectedAdministratorIssuerService(
      issuerConfig,
      dependencies,
      observationAuthority,
      authenticationPolicy,
    );

    if (!issuer) return null;

    administrator = await createProtectedAdministratorService(
      administratorConfig,
      dependencies,
      observationAuthority,
      authenticationPolicy,
    );

    if (!administrator) return null;

    const activeReader = reader;
    const activeIssuer = issuer;
    const activeAdministrator = administrator;

    let closed = false;
    let closing: Promise<boolean> | undefined;
    let attempted = false;

    // Only the terminal-gated facade below can reach this capability.
    const protectedConfirmation = {
      async confirm(
        suppliedOperation: unknown,
        suppliedCredential: unknown,
        challenge: unknown,
        response: unknown,
      ) {
        if (closed || !protectedDiagnosticEnvironmentSafe()) {
          return { status: "UNAVAILABLE" };
        }
        const prepared = prepareAdministratorPermissionOperation(suppliedOperation);
        if (prepared.status !== "PREPARED") {
          return { status: prepared.status === "RESTRICTED_PERMISSION" ? "DENIED" : "INVALID" };
        }
        const { operation } = prepared;
        displayOwnerOperation(operation);
        const credential = structuredClone(suppliedCredential);
        const proof = await activeIssuer.issue(
          operation,credential,challenge,response,
        );
        if (
          !proof
          || proof.status !== "PROOF_PERSISTED"
          || closed
          || !protectedDiagnosticEnvironmentSafe()
        ) return { status: "UNAVAILABLE" };

        displayOwnerProof(proof.proofId);
        return activeAdministrator.execute(operation, credential, {
          proofId: proof.proofId,
          secret: proof.secret,
        });
      },
    };

    const runtime = Object.freeze({
      async begin(
        operation: unknown,
        credential: unknown,
        credentialId: unknown,
      ) {
        if (attempted || closed || !protectedDiagnosticEnvironmentSafe()) {
          return null;
        }

        return activeIssuer.begin(
          operation,credential,credentialId,
        );
      },

      async confirm(
        suppliedOperation: unknown,
        suppliedCredential: unknown,
        challenge: unknown,
        response: unknown,
      ) {
        // Consume before the first await, including on terminal loss.
        if (attempted || closed) {
          return Object.freeze({ status: "UNAVAILABLE" as const });
        }
        attempted = true;
        return runOwnerProtectedConfirmation(
          protectedConfirmation, suppliedOperation, suppliedCredential, challenge, response,
        );
      },

      close(): Promise<boolean> {
        closed = true;

        closing ??= Promise.allSettled([
          activeIssuer.close(),
          activeAdministrator.close(),
          activeReader.$disconnect().then(() => true),
        ]).then(results =>
          results.every(result =>
            result.status === "fulfilled"
            && result.value === true
          ),
        );

        return closing;
      },
    });

    retained = true;
    return runtime;

  } catch {
    return null;

  } finally {
    if (!retained) {
      await Promise.allSettled([
        ...(issuer ? [issuer.close()] : []),
        ...(administrator ? [administrator.close()] : []),
        ...(reader ? [reader.$disconnect()] : []),
      ]);
    }
  }
}

/**
 * Production admission candidate for trusted internal composition.
 *
 * Session admission is necessary but not sufficient for execution.
 * This adapter does not open connections, authorize operations,
 * expose credentials or activate production.
 */
export async function requireProductionAdministratorTransaction(
  transaction: Prisma.TransactionClient,
  role: AdministratorProductionRole,
): Promise<void> {
  if (!protectedDiagnosticEnvironmentSafe()) {
    throw new Error("PROTECTED_CLIENT_ADMISSION_REJECTED");
  }

  const admission =
    await inspectAdministratorProductionTransaction(
      transaction,
      role,
    );

  if (
    admission.admitted !== true
    || !protectedDiagnosticEnvironmentSafe()
    || !(await assessAdministratorProductionAcl(transaction, role))
    || !protectedDiagnosticEnvironmentSafe()
  ) {
    throw new Error("PROTECTED_CLIENT_ADMISSION_REJECTED");
  }
}
