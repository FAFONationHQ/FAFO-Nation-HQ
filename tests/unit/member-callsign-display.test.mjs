import { describe, expect, it } from "vitest";

import {
  formatCallsignDisplay,
  normalizeCallsign,
  validateCallsign,
} from "../../lib/domain/member.ts";

describe("canonical callsign and display capitalization", () => {
  it.each(["Merc", "merc", "MERC", "MeRc"])(
    "preserves display capitalization for %s",
    value => {
      expect(formatCallsignDisplay(value)).toBe(value);
      expect(normalizeCallsign(value)).toBe("merc");
      expect(validateCallsign(value)).toEqual({
        valid: true,
        callsign: "merc",
      });
    },
  );

  it("preserves capitalization during separator normalization", () => {
    expect(formatCallsignDisplay("  Maple__Guard  "))
      .toBe("Maple-Guard");
  });

  it.each([
    "Admin",
    "ADMIN",
    "FAFO Admin",
    "Owner",
    "Security",
    "two words!",
    "-Merc",
    "Merc-",
    "",
    "ab",
  ])("rejects invalid or protected callsign %s", value => {
    expect(formatCallsignDisplay(value)).toBeNull();
  });

  it("preserves canonical uniqueness across display variants", () => {
    const variants = ["Merc", "MERC", "merc"];
    expect(new Set(variants.map(normalizeCallsign)).size).toBe(1);
  });
});