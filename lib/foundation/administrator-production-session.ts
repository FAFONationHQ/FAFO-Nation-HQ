import {
  administratorProductionBinding as binding,
  type AdministratorProductionRole,
} from "./administrator-production-binding";

/**
 * Candidate session identity and privilege admission.
 *
 * This layer is deliberately not an activation mechanism.
 * Evidence must be obtained from the actual transaction
 * connection by the trusted composition.
 */

export const administratorProductionSessionSql = `
SELECT
  current_database()::text AS "database",
  d.oid::text AS "databaseOid",
  current_user::text AS "currentRole",
  session_user::text AS "sessionRole",
  r.rolcanlogin AS "canLogin",
  r.rolsuper AS "superuser",
  r.rolcreatedb AS "createDatabase",
  r.rolcreaterole AS "createRole",
  r.rolinherit AS "inherit",
  r.rolreplication AS "replication",
  r.rolbypassrls AS "bypassRls",
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members m
    WHERE m.member = r.oid
  ) AS "hasMemberships",
  pg_catalog.has_schema_privilege(
    current_user, 'public', 'CREATE'
  ) AS "canCreateInPublic",
  pg_catalog.has_database_privilege(
    current_user, current_database(), 'CREATE'
  ) AS "canCreateInDatabase",
  pg_catalog.has_database_privilege(
    current_user, current_database(), 'TEMP'
  ) AS "canCreateTemporary",
  pg_catalog.current_setting(
    'default_transaction_read_only'
  ) AS "defaultReadOnly",
  pg_catalog.current_setting(
    'transaction_read_only'
  ) AS "transactionReadOnly",
  pg_catalog.current_setting(
    'transaction_isolation'
  ) AS "transactionIsolation",
  pg_catalog.current_setting(
    'synchronous_commit'
  ) AS "synchronousCommit",
  pg_catalog.current_setting(
    'log_statement'
  ) AS "logStatement",
  pg_catalog.current_setting(
    'log_parameter_max_length'
  ) AS "logParameterMaxLength",
  pg_catalog.current_setting(
    'log_parameter_max_length_on_error'
  ) AS "logParameterMaxLengthOnError",
  pg_catalog.current_setting(
    'log_min_duration_statement'
  ) AS "logMinDurationStatement",
  pg_catalog.current_setting(
    'log_min_duration_sample'
  ) AS "logMinDurationSample",
  pg_catalog.current_setting(
    'log_transaction_sample_rate'
  ) AS "logTransactionSampleRate",
  pg_catalog.current_setting(
    'log_duration'
  ) AS "logDuration",
  pg_catalog.current_setting(
    'log_error_verbosity'
  ) AS "logErrorVerbosity",
  pg_catalog.current_setting(
    'log_min_error_statement'
  ) AS "logMinErrorStatement"
FROM pg_catalog.pg_roles r
JOIN pg_catalog.pg_database d
  ON d.datname = current_database()
WHERE r.rolname = current_user
`;

export type AdministratorSessionDenial =
  | "UNKNOWN_ROLE"
  | "INVALID_EVIDENCE"
  | "DATABASE_IDENTITY"
  | "ROLE_IDENTITY"
  | "ELEVATED_AUTHORITY"
  | "TRANSACTION_POLICY"
  | "LOGGING_POLICY";

export type AdministratorSessionAdmission =
  | Readonly<{ admitted: true }>
  | Readonly<{
      admitted: false;
      reason: AdministratorSessionDenial;
    }>;

const deny = (
  reason: AdministratorSessionDenial,
): AdministratorSessionAdmission => ({
  admitted: false,
  reason,
});

const restrictedFlags = [
  "superuser",
  "createDatabase",
  "createRole",
  "inherit",
  "replication",
  "bypassRls",
  "hasMemberships",
  "canCreateInPublic",
  "canCreateInDatabase",
  "canCreateTemporary",
] as const;

const loggingPolicy = Object.freeze({
  logStatement: "none",
  logParameterMaxLength: "0",
  logParameterMaxLengthOnError: "0",
  logMinDurationStatement: "-1",
  logMinDurationSample: "-1",
  logTransactionSampleRate: "0",
  logDuration: "off",
  logErrorVerbosity: "terse",
  logMinErrorStatement: "panic",
});

export function assessAdministratorProductionSession(
  role: AdministratorProductionRole,
  rows: unknown,
): AdministratorSessionAdmission {
  try {
    if (!Object.hasOwn(binding.roles, role)) {
      return deny("UNKNOWN_ROLE");
    }

    if (
      !Array.isArray(rows)
      || rows.length !== 1
      || typeof rows[0] !== "object"
      || rows[0] === null
      || Array.isArray(rows[0])
    ) return deny("INVALID_EVIDENCE");

    const row = rows[0] as Record<string, unknown>;

    if (
      row.database !== binding.database
      || row.databaseOid !== binding.databaseOid
    ) return deny("DATABASE_IDENTITY");

    if (
      row.currentRole !== binding.roles[role]
      || row.sessionRole !== binding.roles[role]
      || row.canLogin !== true
    ) return deny("ROLE_IDENTITY");

    for (const flag of restrictedFlags) {
      if (row[flag] !== false) {
        return deny("ELEVATED_AUTHORITY");
      }
    }

    if (
      row.transactionIsolation !== "serializable"
      || row.synchronousCommit !== "on"
    ) return deny("TRANSACTION_POLICY");

    if (role === "reader") {
      if (
        row.defaultReadOnly !== "on"
        || row.transactionReadOnly !== "on"
      ) return deny("TRANSACTION_POLICY");
    } else if (
      row.defaultReadOnly !== "off"
      || row.transactionReadOnly !== "off"
    ) return deny("TRANSACTION_POLICY");

    for (const [key, expected] of Object.entries(loggingPolicy)) {
      if (row[key] !== expected) {
        return deny("LOGGING_POLICY");
      }
    }

    return { admitted: true };
  } catch {
    return deny("INVALID_EVIDENCE");
  }
}
