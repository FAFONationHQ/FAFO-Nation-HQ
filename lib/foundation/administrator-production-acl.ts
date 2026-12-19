import type { Prisma } from "@prisma/client";
import type {
  AdministratorProductionRole,
} from "./administrator-production-binding";

const roles = ["reader", "issuer", "administrator"] as const;

/**
 * Fixed production RPC and relation privilege contract.
 * No caller-selected SQL, relation or function identifiers.
 */
export const administratorProductionAclSql = `
WITH expected_rpc(signature, permitted_role) AS (
  VALUES
    (
      'public.persist_administrator_operation_proof(text,text,text,bigint,bigint,text,text,timestamptz,timestamptz)',
      'issuer'
    ),
    (
      'public.read_protected_administrator_credential(text,text,text,text)',
      'issuer'
    ),
    (
      'public.create_protected_administrator_challenge(jsonb)',
      'issuer'
    ),
    (
      'public.read_protected_administrator_challenge(text,text,text,text,text)',
      'issuer'
    ),
    (
      'public.observe_administrator_execution_proof(text,text,text,text)',
      'administrator'
    ),
    (
      'public.execute_administrator_operation_proof(text,text,text,text)',
      'administrator'
    )
),
resolved_rpc AS (
  SELECT
    permitted_role,
    pg_catalog.to_regprocedure(signature) AS oid
  FROM expected_rpc
),
expected_reader_columns(table_name, column_name) AS (
  VALUES
    ('AuthenticationIdentity', 'id'),
    ('AuthenticationIdentity', 'memberId'),
    ('AuthenticationIdentity', 'provider'),
    ('AuthenticationIdentity', 'providerSubject'),
    ('AuthenticationIdentity', 'status'),
    ('AuthenticationIdentity', 'verifiedAt'),
    ('AuthenticationIdentity', 'verificationReference'),
    ('AuthenticationIdentity', 'revokedAt'),
    ('AuthenticationIdentity', 'revocationReason'),
    ('AuthenticationIdentity', 'createdAt'),
    ('AuthenticationIdentity', 'updatedAt'),
    ('User', 'id'),
    ('User', 'status'),
    ('User', 'provisioningReference'),
    ('User', 'suspensionEffectiveAt'),
    ('User', 'suspensionReason'),
    ('User', 'createdAt'),
    ('User', 'updatedAt'),
    ('Tenant', 'id'),
    ('Tenant', 'status'),
    ('Tenant', 'provisioningReference'),
    ('Tenant', 'suspensionEffectiveAt'),
    ('Tenant', 'suspensionReason'),
    ('Tenant', 'createdAt'),
    ('Tenant', 'updatedAt'),
    ('TenantMembership', 'id'),
    ('TenantMembership', 'memberId'),
    ('TenantMembership', 'tenantId'),
    ('TenantMembership', 'status'),
    ('TenantMembership', 'provisioningReference'),
    ('TenantMembership', 'suspensionEffectiveAt'),
    ('TenantMembership', 'suspensionReason'),
    ('TenantMembership', 'createdAt'),
    ('TenantMembership', 'updatedAt'),
    ('TenantPermissionGrant', 'id'),
    ('TenantPermissionGrant', 'tenantId'),
    ('TenantPermissionGrant', 'memberId'),
    ('TenantPermissionGrant', 'membershipId'),
    ('TenantPermissionGrant', 'permission'),
    ('TenantPermissionGrant', 'state'),
    ('TenantPermissionGrant', 'version'),
    ('TenantPermissionGrant', 'issuedAt'),
    ('TenantPermissionGrant', 'issuanceReference'),
    ('TenantPermissionGrant', 'revokedAt'),
    ('TenantPermissionGrant', 'revocationReference'),
    ('TenantPermissionGrantEvent', 'tenantId'),
    ('TenantPermissionGrantEvent', 'grantId'),
    ('TenantPermissionGrantEvent', 'version'),
    ('TenantPermissionGrantEvent', 'action'),
    ('TenantPermissionGrantEvent', 'recordedAt'),
    ('TenantPermissionGrantEvent', 'evidenceReference'),
    ('TenantPermissionGrantEvent', 'authorityReference'),
    ('TenantPermissionGrantEvent', 'operationId'),
    ('TenantPermissionGrantEvent', 'subjectId'),
    ('TenantPermissionGrantEvent', 'transactionMarker')
),
relations AS (
  SELECT c.oid, c.relname, c.relrowsecurity
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r','p','v','m','f')
),
authority_relations AS (
  SELECT *
  FROM relations
  WHERE relname IN (
    'AuthenticationIdentity',
    'User',
    'Tenant',
    'TenantMembership',
    'TenantPermissionGrant',
    'TenantPermissionGrantEvent'
  )
),
protected_relations AS (
  SELECT *
  FROM relations
  WHERE relname IN (
    'AdministratorCredentialAnchor',
    'AdministratorOperationChallenge',
    'AdministratorOperationProof'
  )
)
SELECT
  (
    SELECT count(*) = 6
      AND COALESCE(bool_and(
        oid IS NOT NULL
        AND pg_catalog.has_function_privilege(
          current_user, oid, 'EXECUTE'
        ) = (permitted_role = $1::text)
      ), false)
    FROM resolved_rpc
  ) AS "rpcBoundary",
  (
    SELECT count(*) = 6
      AND COALESCE(bool_and(relrowsecurity), false)
    FROM authority_relations
  ) AS "authorityRls",
  (
    SELECT count(*) = 3
      AND COALESCE(bool_and(relrowsecurity), false)
    FROM protected_relations
  ) AS "protectedRls",
  NOT EXISTS (
    SELECT 1 FROM relations
    WHERE pg_catalog.has_any_column_privilege(
      current_user, oid, 'INSERT,UPDATE,REFERENCES'
    )
    OR pg_catalog.has_table_privilege(
      current_user, oid, 'DELETE,TRUNCATE,TRIGGER'
    )
  ) AS "noDirectMutation",
  NOT EXISTS (
    SELECT 1 FROM relations
    WHERE pg_catalog.has_any_column_privilege(
      current_user, oid, 'SELECT'
    )
    AND (
      $1::text <> 'reader'
      OR relname NOT IN (
        'AuthenticationIdentity',
        'User',
        'Tenant',
        'TenantMembership',
        'TenantPermissionGrant',
        'TenantPermissionGrantEvent'
      )
    )
  ) AS "noExcessReads",
  (
    $1::text <> 'reader'
    OR (
      SELECT count(*) = 6
        AND COALESCE(bool_and(
          pg_catalog.has_any_column_privilege(
            current_user, oid, 'SELECT'
          )
        ), false)
      FROM authority_relations
    )
  ) AS "requiredReads",
  (
    $1::text <> 'reader'
    OR (
      NOT EXISTS (
        SELECT 1
        FROM expected_reader_columns expected
        LEFT JOIN authority_relations relation
          ON relation.relname = expected.table_name
        LEFT JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = relation.oid
         AND attribute.attname = expected.column_name
         AND attribute.attnum > 0
         AND NOT attribute.attisdropped
        WHERE attribute.attnum IS NULL
           OR NOT pg_catalog.has_column_privilege(
             current_user,
             relation.oid,
             attribute.attnum,
             'SELECT'
           )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM authority_relations relation
        JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = relation.oid
        WHERE attribute.attnum > 0
          AND NOT attribute.attisdropped
          AND pg_catalog.has_column_privilege(
            current_user,
            relation.oid,
            attribute.attnum,
            'SELECT'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM expected_reader_columns expected
            WHERE expected.table_name = relation.relname
              AND expected.column_name = attribute.attname
          )
      )
    )
  ) AS "exactReaderColumns",
  NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n
      ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND pg_catalog.has_function_privilege(
        current_user, p.oid, 'EXECUTE'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM resolved_rpc permitted
        WHERE permitted.oid = p.oid
          AND permitted.permitted_role = $1::text
      )
  ) AS "noAdditionalPrivilegedFunctions"
`;

const evidenceKeys = [
  "rpcBoundary",
  "authorityRls",
  "protectedRls",
  "noDirectMutation",
  "noExcessReads",
  "requiredReads",
  "exactReaderColumns",
  "noAdditionalPrivilegedFunctions",
] as const;

export async function assessAdministratorProductionAcl(
  transaction: Prisma.TransactionClient,
  role: AdministratorProductionRole,
): Promise<boolean> {
  try {
    if (!roles.includes(role)) return false;

    const rows: unknown = await transaction.$queryRawUnsafe(
      administratorProductionAclSql,
      role,
    );

    if (!Array.isArray(rows) || rows.length !== 1) {
      return false;
    }

    const row: unknown = rows[0];

    if (!row || typeof row !== "object") return false;

    const evidence = row as Record<string, unknown>;

    return Object.keys(evidence).length === evidenceKeys.length
      && evidenceKeys.every(
        key => Object.hasOwn(evidence, key)
          && evidence[key] === true,
      );
  } catch {
    return false;
  }
}
