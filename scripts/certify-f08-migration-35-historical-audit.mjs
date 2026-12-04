import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const migrationName = "20260913008000_gallery_asset_authority_binding";
const migrationPath = resolve("prisma", "migrations", migrationName, "migration.sql");
const expectedChecksum = "5002f41082f82b04d3b2ef35d64df78b17fa468cfae4899ca4b2e684d32dbfdb";
const predecessorName = "20260913007000_gallery_authority_provenance_contract";
const predecessorPath = resolve("prisma", "migrations", predecessorName, "migration.sql");
const expectedPredecessorChecksum = "9d4ddf156109e6a8451145af29dbe28eb2b34a9015a4e00920c2d454997c795c";
const auditMarker = `DO $$
BEGIN
  IF EXISTS (
    WITH sequenced AS (`;
const expectedAuditError = "Gallery asset authority binding history integrity audit failed";

const provenance = (reference, recordedAt = "2026-09-13T12:00:00.000Z") =>
  JSON.stringify({
    authorityReference: `f08-l6-a-${reference}-authority`,
    evidenceReference: `f08-l6-a-${reference}-evidence`,
    recordedAt,
  }).replaceAll("'", "''");

const aggregateInsert = (scenario, state, version) => `
WITH lineage AS (
  SELECT "tenantId", "id" AS "assetId", "masterId", "masterVersion"
  FROM "GalleryAsset"
  ORDER BY "tenantId", "id"
  LIMIT 1
)
INSERT INTO "GalleryAssetAuthorityBinding" (
  "tenantId", "id", "masterId", "masterVersion", "assetId",
  "state", "version", "createdAt", "updatedAt"
)
SELECT "tenantId", 'f08-l6-a-${scenario}-binding', "masterId", "masterVersion", "assetId",
  '${state}', ${version}, TIMESTAMP '2026-09-13 12:00:00', TIMESTAMP '2026-09-13 12:00:00'
FROM lineage;
`;

const eventInsert = ({
  scenario,
  suffix,
  operation,
  action,
  previousState,
  resultingState,
  previousVersion,
  resultingVersion,
  eventProvenance = provenance(`${scenario}-${suffix}`),
}) => `
WITH lineage AS (
  SELECT "tenantId", "id" AS "assetId", "masterId", "masterVersion"
  FROM "GalleryAsset"
  ORDER BY "tenantId", "id"
  LIMIT 1
)
INSERT INTO "GalleryAssetAuthorityBindingEvent" (
  "tenantId", "id", "bindingId", "masterId", "masterVersion", "assetId",
  "operationId", "requestFingerprint", "subjectId", "action",
  "previousState", "resultingState", "previousVersion", "resultingVersion",
  "provenance", "createdAt"
)
SELECT "tenantId", 'f08-l6-a-${scenario}-event-${suffix}', 'f08-l6-a-${scenario}-binding',
  "masterId", "masterVersion", "assetId", 'f08-l6-a-${scenario}-operation-${operation}',
  'f08-l6-a-${scenario}-fingerprint-${suffix}', 'f08-l6-a-subject', '${action}',
  ${previousState === null ? "NULL" : `'${previousState}'`}, '${resultingState}',
  ${previousVersion === null ? "NULL" : previousVersion}, ${resultingVersion},
  '${eventProvenance}'::jsonb, TIMESTAMP '2026-09-13 12:00:00'
FROM lineage;
`;

const establishEvent = (scenario, eventProvenance) => eventInsert({
  scenario,
  suffix: "0",
  operation: "0",
  action: "ESTABLISH",
  previousState: null,
  resultingState: "ACTIVE",
  previousVersion: null,
  resultingVersion: 0,
  eventProvenance,
});

const scenarios = Object.freeze({
  "missing-event": aggregateInsert("missing-event", "ACTIVE", 0),
  "invalid-lifecycle-action": [
    aggregateInsert("invalid-lifecycle-action", "ACTIVE", 1),
    establishEvent("invalid-lifecycle-action"),
    eventInsert({
      scenario: "invalid-lifecycle-action",
      suffix: "1",
      operation: "1",
      action: "REACTIVATE",
      previousState: "ACTIVE",
      resultingState: "ACTIVE",
      previousVersion: 0,
      resultingVersion: 1,
    }),
  ].join(""),
  "noncontiguous-version": [
    aggregateInsert("noncontiguous-version", "INVALIDATED", 2),
    establishEvent("noncontiguous-version"),
    eventInsert({
      scenario: "noncontiguous-version",
      suffix: "2",
      operation: "2",
      action: "INVALIDATE",
      previousState: "ACTIVE",
      resultingState: "INVALIDATED",
      previousVersion: 0,
      resultingVersion: 2,
    }),
  ].join(""),
  "aggregate-terminal-mismatch": [
    aggregateInsert("aggregate-terminal-mismatch", "SUPERSEDED", 1),
    establishEvent("aggregate-terminal-mismatch"),
    eventInsert({
      scenario: "aggregate-terminal-mismatch",
      suffix: "1",
      operation: "1",
      action: "INVALIDATE",
      previousState: "ACTIVE",
      resultingState: "INVALIDATED",
      previousVersion: 0,
      resultingVersion: 1,
    }),
  ].join(""),
  "malformed-provenance": [
    aggregateInsert("malformed-provenance", "ACTIVE", 0),
    establishEvent("malformed-provenance", JSON.stringify({
      authorityReference: "f08-l6-a-malformed-authority",
      evidenceReference: "f08-l6-a-malformed-evidence",
      recordedAt: "not-a-timestamp",
    })),
  ].join(""),
});

const migrationSql = readFileSync(migrationPath, "utf8");
const checksum = createHash("sha256").update(migrationSql).digest("hex");
const predecessorChecksum = createHash("sha256").update(readFileSync(predecessorPath)).digest("hex");
assert.equal(checksum, expectedChecksum, "canonical Migration 35 checksum changed");
assert.equal(predecessorChecksum, expectedPredecessorChecksum, "certified Migration 34 checksum changed");
assert.equal(migrationSql.split(auditMarker).length, 2, "Migration 35 audit boundary is not unique");
assert.ok(migrationSql.trimEnd().endsWith("COMMIT;"), "Migration 35 atomic closure is missing");

for (const [name, fixture] of Object.entries(scenarios)) {
  assert.match(fixture, /INSERT INTO "GalleryAssetAuthorityBinding"/u, `${name} lacks an aggregate`);
  assert.doesNotMatch(fixture, /session_replication_role|DISABLE TRIGGER|ALTER TABLE/iu);
}

const requestedScenario = process.argv.find((argument) => argument.startsWith("--scenario="))?.split("=")[1];
const execute = process.argv.includes("--execute");
const preflight = process.argv.includes("--preflight");
assert.ok(!(execute && preflight), "--execute and --preflight are mutually exclusive");
if (requestedScenario !== undefined) {
  assert.ok(scenarios[requestedScenario], `unknown scenario: ${requestedScenario}`);
}

if (!execute && !preflight) {
  console.log(JSON.stringify({
    mode: "preparation-only",
    migration: migrationName,
    checksum,
    predecessor: predecessorName,
    predecessorChecksum,
    auditBoundary: "immediately before the historical audit DO block",
    scenarios: Object.keys(scenarios),
  }, null, 2));
  process.exit(0);
}

if (execute) {
  assert.ok(requestedScenario, "--execute requires exactly one --scenario=<name>");
} else {
  assert.equal(requestedScenario, undefined, "--preflight does not accept a scenario");
}
const requiredEnvironment = (name) => {
  const value = process.env[name];
  assert.ok(value, `${name} must be explicitly configured`);
  return value;
};
const expectedDatabase = requiredEnvironment("F08_M35_AUDIT_DATABASE");
const expectedUser = requiredEnvironment("F08_M35_AUDIT_USER");
const expectedHost = requiredEnvironment("F08_M35_AUDIT_HOST");
const expectedPort = requiredEnvironment("F08_M35_AUDIT_PORT");
const databaseUrl = new URL(requiredEnvironment("DATABASE_URL"));

assert.match(expectedDatabase, /f08[_-]m35[_-]audit/iu, "database name must explicitly identify the F08 M35 audit target");
assert.notEqual(expectedDatabase, "nrdc_product_truth_cert", "the existing certification database is excluded");
assert.equal(expectedUser, "pkg1b_test", "the restricted certification role is required");
assert.equal(expectedHost, "127.0.0.1", "a loopback target is required");
assert.equal(expectedPort, "55445", "the guarded local port is required");
assert.equal(databaseUrl.hostname, expectedHost);
assert.equal(databaseUrl.port, expectedPort);
assert.equal(decodeURIComponent(databaseUrl.pathname.slice(1)), expectedDatabase);
assert.equal(decodeURIComponent(databaseUrl.username), expectedUser);

const psqlEnvironment = {
  ...process.env,
  PGDATABASE: expectedDatabase,
  PGHOST: expectedHost,
  PGPORT: expectedPort,
  PGUSER: expectedUser,
  PGPASSWORD: decodeURIComponent(databaseUrl.password),
};
const psql = (arguments_, options = {}) => spawnSync(
  "psql",
  ["--no-psqlrc", "--set", "ON_ERROR_STOP=1", ...arguments_],
  { encoding: "utf8", env: psqlEnvironment, ...options },
);
const query = (sql) => {
  const result = psql(["--tuples-only", "--no-align", "--command", sql]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
};
const predecessorDataFingerprint = () => {
  const tables = JSON.parse(query(`
    SELECT coalesce(json_agg(table_name ORDER BY table_name), '[]'::json)
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
  `));
  const hash = createHash("sha256");
  for (const table of tables) {
    const quotedTable = `"${table.replaceAll('"', '""')}"`;
    hash.update(`${table}\n`);
    hash.update(query(`SELECT to_jsonb(row_value)::text FROM ${quotedTable} row_value ORDER BY to_jsonb(row_value)::text;`));
    hash.update("\n");
  }
  return hash.digest("hex");
};

const identity = JSON.parse(query(`
  SELECT json_build_object(
    'database', current_database(),
    'user', current_user,
    'loopback', inet_server_addr() = inet '127.0.0.1',
    'port', inet_server_port(),
    'replicationRole', current_setting('session_replication_role'),
    'superuser', rol.rolsuper,
    'createRole', rol.rolcreaterole,
    'createDb', rol.rolcreatedb,
    'replication', rol.rolreplication,
    'bypassRls', rol.rolbypassrls
  )
  FROM pg_roles rol WHERE rol.rolname = current_user;
`));
assert.deepEqual(identity, {
  database: expectedDatabase,
  user: expectedUser,
  loopback: true,
  port: Number(expectedPort),
  replicationRole: "origin",
  superuser: false,
  createRole: false,
  createDb: false,
  replication: false,
  bypassRls: false,
});

const snapshotSql = `
  SELECT json_build_object(
    'migrationCount', (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
    'incompleteCount', (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL),
    'head', (SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at DESC, migration_name DESC LIMIT 1),
    'migrationFingerprint', (SELECT md5(coalesce(string_agg(migration_name || ':' || checksum, E'\\n' ORDER BY migration_name), '')) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
    'masterVersionFingerprint', (SELECT md5(coalesce(string_agg(to_jsonb(row_value)::text, E'\\n' ORDER BY row_value."tenantId", row_value."masterId", row_value."version"), '')) FROM "GalleryMasterVersion" row_value),
    'assetFingerprint', (SELECT md5(coalesce(string_agg(to_jsonb(row_value)::text, E'\\n' ORDER BY row_value."tenantId", row_value."id"), '')) FROM "GalleryAsset" row_value),
    'provenanceValidatorFingerprint', (SELECT md5(pg_get_functiondef(proc.oid)) FROM pg_proc proc JOIN pg_namespace ns ON ns.oid = proc.pronamespace WHERE ns.nspname = 'public' AND proc.proname = 'gallery_authority_provenance_is_valid'),
    'schemaFingerprint', (
      SELECT md5(coalesce(string_agg(object_definition, E'\\n' ORDER BY object_definition), ''))
      FROM (
        SELECT 'relation:' || cls.relkind::text || ':' || cls.relname AS object_definition
        FROM pg_class cls JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        WHERE ns.nspname = 'public'
        UNION ALL
        SELECT 'column:' || cls.relname || ':' || attr.attnum || ':' || attr.attname || ':'
          || pg_catalog.format_type(attr.atttypid, attr.atttypmod) || ':' || attr.attnotnull || ':'
          || coalesce(pg_get_expr(def.adbin, def.adrelid), '')
        FROM pg_attribute attr
        JOIN pg_class cls ON cls.oid = attr.attrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        LEFT JOIN pg_attrdef def ON def.adrelid = attr.attrelid AND def.adnum = attr.attnum
        WHERE ns.nspname = 'public' AND attr.attnum > 0 AND NOT attr.attisdropped
        UNION ALL
        SELECT 'constraint:' || constraint_value.conname || ':' || pg_get_constraintdef(constraint_value.oid)
        FROM pg_constraint constraint_value
        JOIN pg_namespace ns ON ns.oid = constraint_value.connamespace
        WHERE ns.nspname = 'public'
        UNION ALL
        SELECT 'index:' || index_value.relname || ':' || pg_get_indexdef(index_value.oid)
        FROM pg_class index_value JOIN pg_namespace ns ON ns.oid = index_value.relnamespace
        WHERE ns.nspname = 'public' AND index_value.relkind = 'i'
        UNION ALL
        SELECT 'function:' || proc.proname || ':' || pg_get_functiondef(proc.oid)
        FROM pg_proc proc JOIN pg_namespace ns ON ns.oid = proc.pronamespace
        WHERE ns.nspname = 'public'
        UNION ALL
        SELECT 'trigger:' || trigger_value.tgname || ':' || pg_get_triggerdef(trigger_value.oid)
        FROM pg_trigger trigger_value
        JOIN pg_class cls ON cls.oid = trigger_value.tgrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        WHERE ns.nspname = 'public' AND NOT trigger_value.tgisinternal
      ) schema_objects
    ),
    'authorityFingerprint', (
      SELECT md5(coalesce(string_agg(object_definition, E'\\n' ORDER BY object_definition), ''))
      FROM (
        SELECT 'function:' || proc.proname || ':' || pg_get_functiondef(proc.oid) AS object_definition
        FROM pg_proc proc JOIN pg_namespace ns ON ns.oid = proc.pronamespace
        WHERE ns.nspname = 'public'
          AND (proc.proname LIKE '%authority%' OR proc.proname LIKE '%presentation%')
        UNION ALL
        SELECT 'trigger:' || trigger_value.tgname || ':' || pg_get_triggerdef(trigger_value.oid)
        FROM pg_trigger trigger_value
        JOIN pg_class cls ON cls.oid = trigger_value.tgrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        WHERE ns.nspname = 'public' AND NOT trigger_value.tgisinternal
          AND (trigger_value.tgname LIKE '%Authority%' OR trigger_value.tgname LIKE '%Presentation%')
      ) authority_objects
    ),
    'lineageCount', (SELECT count(*) FROM "GalleryAsset")
  );
`;
const before = {
  ...JSON.parse(query(snapshotSql)),
  predecessorDataFingerprint: predecessorDataFingerprint(),
};
assert.equal(before.migrationCount, 34, "Migration 34 must be the completed predecessor boundary");
assert.equal(before.incompleteCount, 0, "predecessor ledger contains an incomplete migration");
assert.equal(before.head, predecessorName);
assert.ok(Number(before.lineageCount) > 0, "one valid Migration 34 GalleryAsset lineage is required");
assert.equal(query(`SELECT checksum FROM "_prisma_migrations" WHERE migration_name = '${predecessorName}' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`), expectedPredecessorChecksum);
assert.equal(query(`SELECT count(*) FROM "_prisma_migrations" WHERE migration_name = '${migrationName}'`), "0");

if (preflight) {
  console.log(JSON.stringify({
    status: "PASS",
    mode: "read-only-preflight",
    canonicalMigrationExecuted: false,
    target: identity,
    baseline: before,
  }, null, 2));
  process.exit(0);
}

const instrumentedSql = migrationSql.replace(auditMarker, () => `${scenarios[requestedScenario]}\n${auditMarker}`);
const temporaryDirectory = mkdtempSync(join(tmpdir(), "f08-m35-audit-"));
const instrumentedPath = join(temporaryDirectory, `${requestedScenario}.sql`);
try {
  writeFileSync(instrumentedPath, instrumentedSql, { encoding: "utf8", flag: "wx" });
  const execution = psql(["--file", instrumentedPath]);
  assert.notEqual(execution.status, 0, "instrumented migration unexpectedly succeeded");
  assert.match(`${execution.stdout}\n${execution.stderr}`, new RegExp(expectedAuditError, "u"));
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

const after = {
  ...JSON.parse(query(snapshotSql)),
  predecessorDataFingerprint: predecessorDataFingerprint(),
};
assert.deepEqual(after, before, "predecessor ledger, data, or integrity fingerprints changed");
assert.equal(query(`SELECT count(*) FROM "_prisma_migrations" WHERE migration_name = '${migrationName}'`), "0");
assert.equal(query(`
  SELECT count(*) FROM pg_class relation
  JOIN pg_namespace ns ON ns.oid = relation.relnamespace
  WHERE ns.nspname = 'public'
    AND relation.relname IN ('GalleryAssetAuthorityBinding', 'GalleryAssetAuthorityBindingEvent');
`), "0");
assert.equal(query(`
  SELECT count(*) FROM pg_proc proc
  JOIN pg_namespace ns ON ns.oid = proc.pronamespace
  WHERE ns.nspname = 'public'
    AND proc.proname IN (
      'protect_gallery_asset_authority_binding',
      'protect_gallery_asset_authority_binding_event',
      'enforce_gallery_asset_authority_binding_event_completeness'
    );
`), "0");
assert.equal(query(`
  SELECT count(*) FROM pg_trigger
  WHERE NOT tgisinternal
    AND tgname LIKE 'GalleryAssetAuthorityBinding%';
`), "0");

console.log(JSON.stringify({
  status: "PASS",
  scenario: requestedScenario,
  expectedAuditError,
  rollbackVerified: true,
  canonicalMigrationExecuted: false,
}, null, 2));
