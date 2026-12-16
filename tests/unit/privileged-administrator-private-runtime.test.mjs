import { describe,expect,it } from "vitest";

import {
  createPrivateAdministratorRuntime,
} from "../../lib/foundation/privileged-administrator-composition.ts";

const database = "nrdc_d37_" + "a".repeat(32);

const url = role =>
  `postgresql://${role}:synthetic-test-only@127.0.0.1:60033/${database}?schema=public`;

const configuration = Object.freeze({
  mode: "ISOLATED_LAB",
  readerDatabaseUrl: url("nrdc_d48_authority_reader"),
  issuerDatabaseUrl: url("nrdc_d23_issuer"),
  administratorDatabaseUrl: url("nrdc_d23_administrator"),
  databaseOid: "1",
});

const observation = Object.freeze({
  async observe() {
    throw new Error("Unexpected provider access");
  },
});

describe("private administrator runtime admission", () => {
  it("is closed without explicit configuration or when disabled", async () => {
    expect(await createPrivateAdministratorRuntime()).toBeNull();

    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      mode: "DISABLED",
    },observation)).toBeNull();
  });

  it("rejects missing provider authority", async () => {
    expect(await createPrivateAdministratorRuntime(
      configuration,
    )).toBeNull();
  });

  it("rejects substituted reader credentials before connection", async () => {
    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      readerDatabaseUrl: configuration.issuerDatabaseUrl,
    },observation)).toBeNull();
  });

  it("rejects mismatched database identities", async () => {
    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      issuerDatabaseUrl:
        configuration.issuerDatabaseUrl.replace(
          database,"nrdc_d37_" + "b".repeat(32),
        ),
    },observation)).toBeNull();
  });

  it("rejects unapproved connection options and execution roles", async () => {
    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      readerDatabaseUrl:
        configuration.readerDatabaseUrl + "&schema=public",
    },observation)).toBeNull();

    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      administratorDatabaseUrl: configuration.issuerDatabaseUrl,
    },observation)).toBeNull();
  });

  it("does not admit a remote or production connection", async () => {
    expect(await createPrivateAdministratorRuntime({
      ...configuration,
      readerDatabaseUrl:
        configuration.readerDatabaseUrl.replace(
          "127.0.0.1","example.invalid",
        ),
    },observation)).toBeNull();
  });
});