export const validIdentifierVectors = Object.freeze([
  "A",
  "7",
  "A" + "a".repeat(127),
  "a.b_C:d-e",
  "1._:-",
]);

export const invalidIdentifierVectors = Object.freeze([
  "",
  "A" + "a".repeat(128),
  ".abc",
  "_abc",
  ":abc",
  "-abc",
  " authority",
  "authority ",
  "authority ref",
  "authority\nref",
  "authority\tref",
  "authority\u0000ref",
  "Café",
  "權威",
  "authority-🔒",
]);

export const jsonRepresentableInvalidIdentifierValues = Object.freeze([
  null,
  123,
  true,
  false,
  Object.freeze(["authority"]),
  Object.freeze({ id: "authority" }),
]);

export const javascriptOnlyInvalidIdentifierValues = Object.freeze([
  undefined,
  new String("authority"),
  Object.freeze({ toString: () => "authority" }),
]);

export const invalidIdentifierTypes = Object.freeze([
  ...jsonRepresentableInvalidIdentifierValues,
  ...javascriptOnlyInvalidIdentifierValues,
]);

export const validTimestampVectors = Object.freeze([
  "2026-09-13T12:00:00Z",
  "2026-09-13T12:00:00.123Z",
  "2026-09-13T12:00:00+05:30",
  "2026-09-13T12:00:00.123-07:00",
  "2026-09-13T12:00:00+00:00",
  "2026-09-13T12:00:00+14:00",
  "2026-09-13T12:00:00-14:00",
  "0001-01-01T00:00:00Z",
  "0099-12-31T23:59:59.999Z",
  "0100-01-01T00:00:00Z",
  "2000-02-29T00:00:00Z",
  "2028-02-29T12:00:00Z",
  "9999-12-31T23:59:59.999Z",
  "0001-01-01T00:00:00+14:00",
  "9999-12-31T23:59:59.999-14:00",
]);

export const invalidTimestampVectors = Object.freeze([
  "",
  "2026-02-30T12:00:00Z",
  "2027-02-29T12:00:00Z",
  "1900-02-29T00:00:00Z",
  "2026-00-10T12:00:00Z",
  "2026-01-00T12:00:00Z",
  "2026-09-13T24:00:00Z",
  "2026-09-13T12:60:00Z",
  "2026-09-13T12:00:60Z",
  "2026-09-13T12:00:00",
  "2026-09-13",
  "2026-09-13T12:00:00.1Z",
  "2026-09-13T12:00:00.12Z",
  "2026-09-13T12:00:00.1234Z",
  "2026-09-13T12:00:00z",
  "2026-09-13T12:00:00+5:30",
  "2026-09-13T12:00:00+0500",
  "2026-09-13T12:00:00+14:01",
  "2026-09-13T12:00:00+15:00",
  "2026-09-13T12:00:00-14:01",
  "2026-09-13T12:00:00-00:00",
  "0000-12-31T23:59:59Z",
  "10000-01-01T00:00:00Z",
  "infinity",
  "-infinity",
  "epoch",
  "now",
  " 2026-09-13T12:00:00Z",
  "2026-09-13T12:00:00Z ",
  "2026-09-13T12:00:00Z\n",
  "2026-09-13T12:00:00\u0000Z",
]);

export const jsonRepresentableInvalidTimestampValues = Object.freeze([
  null,
  123,
  true,
  false,
  Object.freeze(["2026-09-13T12:00:00Z"]),
  Object.freeze({ value: "2026-09-13T12:00:00Z" }),
]);

export const javascriptOnlyInvalidTimestampValues = Object.freeze([
  undefined,
  new String("2026-09-13T12:00:00Z"),
]);

export const invalidTimestampTypes = Object.freeze([
  ...jsonRepresentableInvalidTimestampValues,
  ...javascriptOnlyInvalidTimestampValues,
]);

export const validEvidenceVector = Object.freeze({
  authorityReference: "Authority-A",
  evidenceReference: "evidence:a.1",
  recordedAt: "2026-09-13T12:00:00.000+00:00",
  domainSpecificField: Object.freeze({ preserved: true }),
});

export const chronologicalTimestampVectors = Object.freeze([
  Object.freeze(["2026-01-01T00:00:00Z", "2025-12-31T19:00:00-05:00"]),
  Object.freeze(["2026-09-13T12:00:00.123Z", "2026-09-13T05:00:00.123-07:00"]),
  Object.freeze(["0001-01-01T00:00:00Z"]),
  Object.freeze(["0099-12-31T23:59:59.999Z"]),
  Object.freeze(["0001-01-01T00:00:00+14:00"]),
  Object.freeze(["9999-12-31T23:59:59.999-14:00"]),
]);
