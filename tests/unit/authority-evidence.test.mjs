import assert from "node:assert/strict";
import { test } from "vitest";

import {
  authorityEvidenceFieldsAreValid,
  authorityEvidenceIdentifierIsValid,
  authorityEvidenceTimestampIsValid,
  parseAuthorityEvidenceTimestamp,
} from "../../lib/domain/authority-evidence.ts";
import {
  invalidIdentifierTypes,
  invalidIdentifierVectors,
  invalidTimestampTypes,
  invalidTimestampVectors,
  validEvidenceVector,
  validIdentifierVectors,
  validTimestampVectors,
} from "../fixtures/authority-evidence-vectors.mjs";

test("Gallery evidence identifiers require exact primitive ASCII values", () => {
  for (const value of validIdentifierVectors) assert.equal(authorityEvidenceIdentifierIsValid(value), true, value);
  for (const value of invalidIdentifierVectors) assert.equal(authorityEvidenceIdentifierIsValid(value), false, value);
  for (const value of invalidIdentifierTypes) assert.equal(authorityEvidenceIdentifierIsValid(value), false);
  assert.equal(authorityEvidenceIdentifierIsValid("Authority"), true);
  assert.equal(authorityEvidenceIdentifierIsValid("authority"), true);
});

test("authority timestamps accept the approved lexical and Gregorian boundaries", () => {
  for (const value of validTimestampVectors) {
    assert.equal(authorityEvidenceTimestampIsValid(value), true, value);
    assert.equal(parseAuthorityEvidenceTimestamp(value)?.original, value);
  }
});

test("authority timestamps reject malformed, non-finite, coercible, and normalizable inputs", () => {
  for (const value of invalidTimestampVectors) {
    assert.equal(authorityEvidenceTimestampIsValid(value), false, value);
    assert.equal(parseAuthorityEvidenceTimestamp(value), null, value);
  }
  for (const value of invalidTimestampTypes) {
    assert.equal(authorityEvidenceTimestampIsValid(value), false);
    assert.equal(parseAuthorityEvidenceTimestamp(value), null);
  }
});

test("chronological derivation handles low years, offsets, and UTC boundary crossings", () => {
  assert.equal(parseAuthorityEvidenceTimestamp("0001-01-01T00:00:00Z")?.epochMilliseconds, -62135596800000);
  assert.equal(parseAuthorityEvidenceTimestamp("9999-12-31T23:59:59.999Z")?.epochMilliseconds, 253402300799999);
  assert.equal(
    parseAuthorityEvidenceTimestamp("2026-01-01T00:00:00Z")?.epochMilliseconds,
    parseAuthorityEvidenceTimestamp("2025-12-31T19:00:00-05:00")?.epochMilliseconds,
  );
  assert.equal(
    parseAuthorityEvidenceTimestamp("0001-01-01T00:00:00+14:00")?.epochMilliseconds,
    parseAuthorityEvidenceTimestamp("0001-01-01T00:00:00Z").epochMilliseconds - 14 * 60 * 60 * 1000,
  );
  assert.equal(
    parseAuthorityEvidenceTimestamp("9999-12-31T23:59:59.999-14:00")?.epochMilliseconds,
    parseAuthorityEvidenceTimestamp("9999-12-31T23:59:59.999Z").epochMilliseconds + 14 * 60 * 60 * 1000,
  );
});

test("evidence fields validate only the required authority-owned values", () => {
  const valid = structuredClone(validEvidenceVector);
  assert.equal(authorityEvidenceFieldsAreValid(valid), true);
  assert.equal(valid.recordedAt, "2026-09-13T12:00:00.000+00:00");
  for (const field of ["authorityReference", "evidenceReference", "recordedAt"]) {
    const missing = { ...valid };
    delete missing[field];
    assert.equal(authorityEvidenceFieldsAreValid(missing), false, field);
    assert.equal(authorityEvidenceFieldsAreValid({ ...valid, [field]: null }), false, field);
  }
  assert.equal(authorityEvidenceFieldsAreValid(null), false);
  assert.equal(authorityEvidenceFieldsAreValid("evidence"), false);
});
