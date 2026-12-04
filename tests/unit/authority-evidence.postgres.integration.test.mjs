import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, test } from "vitest";

import {
  authorityEvidenceFieldsAreValid,
  parseAuthorityEvidenceTimestamp,
} from "../../lib/domain/authority-evidence.ts";
import {
  chronologicalTimestampVectors,
  invalidIdentifierVectors,
  invalidTimestampVectors,
  javascriptOnlyInvalidIdentifierValues,
  javascriptOnlyInvalidTimestampValues,
  jsonRepresentableInvalidIdentifierValues,
  jsonRepresentableInvalidTimestampValues,
  validEvidenceVector,
  validIdentifierVectors,
  validTimestampVectors,
} from "../fixtures/authority-evidence-vectors.mjs";

const prisma = new PrismaClient();
const expectedDatabase = process.env.AUTHORITY_EVIDENCE_TEST_DATABASE ?? "nrdc_product_truth_cert";
const expectedUser = process.env.AUTHORITY_EVIDENCE_TEST_USER ?? "pkg1b_test";
const expectedHost = process.env.AUTHORITY_EVIDENCE_TEST_HOST ?? "127.0.0.1";
const expectedPort = Number(process.env.AUTHORITY_EVIDENCE_TEST_PORT ?? "55445");

const databaseValid = async (value) => {
  const serialized = JSON.stringify(value);
  assert.notEqual(serialized, undefined, "database equivalence requires a JSON-representable value");
  const rows = await prisma.$queryRawUnsafe(
    'SELECT "gallery_authority_provenance_is_valid"($1::jsonb) AS valid',
    serialized,
  );
  return rows[0].valid;
};

const databaseRejectsUnrepresentableJson = async (value, label) => {
  await assert.rejects(
    databaseValid(value),
    (error) => error?.code === "P2010" && error?.meta?.code === "22P05",
    label,
  );
};

beforeAll(async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must identify the pre-verified disposable target");
  const rows = await prisma.$queryRawUnsafe(`
    SELECT current_database() AS database,
      current_user AS user,
      inet_server_addr() = $1::inet AS host_matches,
      inet_server_port() AS port,
      current_setting('session_replication_role') AS replication_role,
      role.rolsuper AS superuser,
      role.rolcreatedb AS create_database,
      role.rolcreaterole AS create_role,
      role.rolreplication AS replication
    FROM pg_roles role
    WHERE role.rolname = current_user
  `, expectedHost);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    database: expectedDatabase,
    user: expectedUser,
    host_matches: true,
    port: expectedPort,
    replication_role: "origin",
    superuser: false,
    create_database: false,
    create_role: false,
    replication: false,
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

test("identifier vectors are equivalent for both required evidence fields", async () => {
  for (const field of ["authorityReference", "evidenceReference"]) {
    for (const value of validIdentifierVectors) {
      const evidence = { ...validEvidenceVector, [field]: value };
      assert.equal(authorityEvidenceFieldsAreValid(evidence), true, `${field}:${String(value)}`);
      assert.equal(await databaseValid(evidence), true, `${field}:${String(value)}`);
    }
    for (const value of [...invalidIdentifierVectors, ...jsonRepresentableInvalidIdentifierValues]) {
      const evidence = { ...validEvidenceVector, [field]: value };
      assert.equal(authorityEvidenceFieldsAreValid(evidence), false, `${field}:${String(value)}`);
      if (typeof value === "string" && value.includes("\u0000")) {
        await databaseRejectsUnrepresentableJson(evidence, `${field}:NUL`);
      } else {
        assert.equal(await databaseValid(evidence), false, `${field}:${String(value)}`);
      }
    }
  }
});

test("timestamp vectors have identical application and database validity", async () => {
  for (const value of validTimestampVectors) {
    const evidence = { ...validEvidenceVector, recordedAt: value };
    assert.equal(authorityEvidenceFieldsAreValid(evidence), true, String(value));
    assert.equal(await databaseValid(evidence), true, String(value));
  }
  for (const value of [...invalidTimestampVectors, ...jsonRepresentableInvalidTimestampValues]) {
    const evidence = { ...validEvidenceVector, recordedAt: value };
    assert.equal(authorityEvidenceFieldsAreValid(evidence), false, String(value));
    if (typeof value === "string" && value.includes("\u0000")) {
      await databaseRejectsUnrepresentableJson(evidence, "recordedAt:NUL");
    } else {
      assert.equal(await databaseValid(evidence), false, String(value));
    }
  }
});

test("missing fields, JSON null, invalid JSON roots, and SQL NULL fail equivalently", async () => {
  assert.equal(await databaseValid(validEvidenceVector), true);
  for (const field of ["authorityReference", "evidenceReference", "recordedAt"]) {
    const missing = { ...validEvidenceVector };
    delete missing[field];
    assert.equal(authorityEvidenceFieldsAreValid(missing), false, `missing:${field}`);
    assert.equal(await databaseValid(missing), false, `missing:${field}`);
    const jsonNull = { ...validEvidenceVector, [field]: null };
    assert.equal(authorityEvidenceFieldsAreValid(jsonNull), false, `null:${field}`);
    assert.equal(await databaseValid(jsonNull), false, `null:${field}`);
  }
  for (const value of [null, "evidence", 123, true, [validEvidenceVector]]) {
    assert.equal(authorityEvidenceFieldsAreValid(value), false, `root:${String(value)}`);
    assert.equal(await databaseValid(value), false, `root:${String(value)}`);
  }
  const rows = await prisma.$queryRawUnsafe(
    'SELECT "gallery_authority_provenance_is_valid"(NULL::jsonb) AS valid',
  );
  assert.equal(rows[0].valid, false);
});

test("JavaScript-only coercible values are rejected before JSON equivalence", () => {
  for (const value of javascriptOnlyInvalidIdentifierValues) {
    assert.equal(authorityEvidenceFieldsAreValid({ ...validEvidenceVector, authorityReference: value }), false);
  }
  for (const value of javascriptOnlyInvalidTimestampValues) {
    assert.equal(authorityEvidenceFieldsAreValid({ ...validEvidenceVector, recordedAt: value }), false);
  }
  assert.equal(JSON.stringify(undefined), undefined);
  assert.equal(JSON.stringify(new String("authority")), '"authority"');
});

test("accepted timestamps preserve application and PostgreSQL chronology after validity", async () => {
  for (const equivalentGroup of chronologicalTimestampVectors) {
    const applicationEpochs = equivalentGroup.map((value) => {
      const parsed = parseAuthorityEvidenceTimestamp(value);
      assert.ok(parsed, value);
      assert.equal(parsed.original, value);
      return parsed.epochMilliseconds;
    });
    for (let index = 1; index < applicationEpochs.length; index += 1) {
      assert.equal(applicationEpochs[index], applicationEpochs[0], equivalentGroup.join(" = "));
    }
    for (let index = 0; index < equivalentGroup.length; index += 1) {
      const value = equivalentGroup[index];
      assert.equal(await databaseValid({ ...validEvidenceVector, recordedAt: value }), true, value);
      const rows = await prisma.$queryRawUnsafe(
        'SELECT (extract(epoch FROM $1::timestamptz) * 1000)::bigint AS epoch_milliseconds',
        value,
      );
      assert.equal(rows[0].epoch_milliseconds, BigInt(applicationEpochs[index]), value);
    }
  }
});
