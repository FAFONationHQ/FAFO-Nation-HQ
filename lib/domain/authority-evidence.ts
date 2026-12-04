const AUTHORITY_EVIDENCE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const AUTHORITY_EVIDENCE_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

export type ParsedAuthorityEvidenceTimestamp = Readonly<{
  original: string;
  epochMilliseconds: number;
}>;

export type ValidAuthorityEvidenceFields = Readonly<{
  authorityReference: string;
  evidenceReference: string;
  recordedAt: string;
}>;

const isLeapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
};

/** Gregorian civil date to days since 1970-01-01, including years below 100. */
const daysFromCivil = (year: number, month: number, day: number): number => {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const monthPrime = month + (month > 2 ? -3 : 9);
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4)
    - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
};

export function authorityEvidenceIdentifierIsValid(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = AUTHORITY_EVIDENCE_IDENTIFIER.exec(value);
  return match?.[0] === value;
}

export function parseAuthorityEvidenceTimestamp(
  value: unknown,
): ParsedAuthorityEvidenceTimestamp | null {
  if (typeof value !== "string") return null;
  const match = AUTHORITY_EVIDENCE_TIMESTAMP.exec(value);
  if (!match || match[0] !== value) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millisecond = match[7] === undefined ? 0 : Number(match[7]);
  if (year < 1 || year > 9999 || month < 1 || month > 12
    || day < 1 || day > daysInMonth(year, month)
    || hour > 23 || minute > 59 || second > 59) return null;

  let offsetMinutes = 0;
  if (match[8] !== "Z") {
    const offsetHour = Number(match[10]);
    const offsetMinute = Number(match[11]);
    if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)
      || (match[9] === "-" && offsetHour === 0 && offsetMinute === 0)) return null;
    offsetMinutes = (offsetHour * 60 + offsetMinute) * (match[9] === "+" ? 1 : -1);
  }

  const epochMilliseconds = daysFromCivil(year, month, day) * 86_400_000
    + hour * 3_600_000 + minute * 60_000 + second * 1_000 + millisecond
    - offsetMinutes * 60_000;
  if (!Number.isSafeInteger(epochMilliseconds)) return null;
  return Object.freeze({ original: value, epochMilliseconds });
}

export function authorityEvidenceTimestampIsValid(value: unknown): value is string {
  return parseAuthorityEvidenceTimestamp(value) !== null;
}

export function authorityEvidenceFieldsAreValid(
  value: unknown,
): value is ValidAuthorityEvidenceFields {
  if (value === null || typeof value !== "object") return false;
  const fields = value as Partial<Record<keyof ValidAuthorityEvidenceFields, unknown>>;
  return authorityEvidenceIdentifierIsValid(fields.authorityReference)
    && authorityEvidenceIdentifierIsValid(fields.evidenceReference)
    && authorityEvidenceTimestampIsValid(fields.recordedAt);
}
