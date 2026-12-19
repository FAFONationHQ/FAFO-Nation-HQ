import { describe, expect, it } from "vitest";

import {
  administratorProductionBinding as binding,
  matchesAdministratorProductionUrl as matches,
  matchesAdministratorProductionConfiguration as matchesConfig,
} from "../../lib/foundation/administrator-production-binding.ts";

const parameters =
  "schema=public&sslmode=require&sslaccept=strict&channel_binding=require";

const uri = (role) =>
  `postgresql://${binding.roles[role]}:synthetic-only@${binding.endpoint}/neondb?${parameters}`;

const config = () => ({
  readerDatabaseUrl: uri("reader"),
  issuerDatabaseUrl: uri("issuer"),
  administratorDatabaseUrl: uri("administrator"),
  databaseOid: binding.databaseOid,
});

describe("production administrator connection binding", () => {
  it("retains disabled commissioning status", () => {
    expect(binding.activation).toBe("DISABLED");
    expect(binding.status).toBe("CANDIDATE_NOT_COMMISSIONED");
    expect(Object.isFrozen(binding)).toBe(true);
    expect(Object.isFrozen(binding.roles)).toBe(true);
  });

  for (const role of ["reader", "issuer", "administrator"]) {
    it(`accepts exact synthetic ${role} configuration`, () => {
      expect(matches(uri(role), role)).toBe(true);
    });
  }

  const invalid = [
    ["wrong endpoint", u => u.replace(binding.endpoint, "example.invalid")],
    ["pooler endpoint", u => u.replace(".c-9.", "-pooler.c-9.")],
    ["loopback", u => u.replace(binding.endpoint, "127.0.0.1")],
    ["wrong database", u => u.replace("/neondb?", "/other?")],
    ["wrong port", u => u.replace("/neondb?", ":5433/neondb?")],
    ["wrong protocol", u => u.replace("postgresql:", "http:")],
    ["owner role", u => u.replace(binding.roles.reader, "neondb_owner")],
    ["founder role", u => u.replace(binding.roles.reader, "fafo_founder_runtime")],
    ["missing password", u => u.replace(":synthetic-only@", "@")],
    ["TLS downgrade", u => u.replace("sslmode=require", "sslmode=disable")],
    ["certificate downgrade", u => u.replace("sslaccept=strict", "sslaccept=accept_invalid_certs")],
    ["binding downgrade", u => u.replace("channel_binding=require", "channel_binding=prefer")],
    ["missing binding", u => u.replace("&channel_binding=require", "")],
    ["wrong schema", u => u.replace("schema=public", "schema=private")],
    ["duplicate TLS", u => u + "&sslmode=require"],
    ["arbitrary options", u => u + "&options=anything"],
    ["arbitrary certificate", u => u + "&sslcert=untrusted.pem"],
    ["excessive pool", u => u + "&connection_limit=100"],
    ["excessive timeout", u => u + "&connect_timeout=60"],
    ["fragment", u => u + "#fragment"],
    ["whitespace", u => " " + u],
  ];

  for (const [name, change] of invalid) {
    it(`rejects ${name}`, () => {
      expect(matches(change(uri("reader")), "reader")).toBe(false);
    });
  }

  it("accepts bounded connection parameters", () => {
    expect(matches(
      uri("reader") + "&connection_limit=1&connect_timeout=5&pool_timeout=5",
      "reader",
    )).toBe(true);
  });

  it("rejects malformed and unknown inputs", () => {
    expect(matches(null, "reader")).toBe(false);
    expect(matches("not-a-url", "reader")).toBe(false);
    expect(matches(uri("reader"), "unknown")).toBe(false);
  });

  it("accepts the exact three-role configuration", () => {
    expect(matchesConfig(config())).toBe(true);
  });

  it("rejects role substitution", () => {
    expect(matchesConfig({
      ...config(),
      issuerDatabaseUrl: uri("administrator"),
    })).toBe(false);
  });

  it("rejects database identity substitution", () => {
    expect(matchesConfig({
      ...config(),
      databaseOid: "16395",
    })).toBe(false);
  });

  it("rejects caller-supplied activation", () => {
    expect(matchesConfig({
      ...config(),
      activation: "ENABLED",
    })).toBe(false);
  });

  it("rejects incomplete configuration", () => {
    expect(matchesConfig({
      readerDatabaseUrl: uri("reader"),
    })).toBe(false);
  });
});
