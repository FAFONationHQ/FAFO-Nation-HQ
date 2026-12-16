import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  terminal: { isTTY: true, fd: 2 },
  output: vi.fn((_fd, bytes) => bytes.length),
  commissioning: vi.fn(),
}));

vi.mock("node:process", async original => ({
  ...await original(),
  stderr: state.terminal,
}));

vi.mock("node:fs", async original => ({
  ...await original(),
  writeSync: state.output,
}));

vi.mock("../../lib/foundation/initial-administrator-commissioning", () => ({
  commissionInitialAdministrator: state.commissioning,
}));

import {
  runOwnerProtectedConfirmation,
  runOwnerInitialCommissioning,
} from "../../lib/foundation/administrator-owner-operator";

beforeEach(() => {
  vi.clearAllMocks();
  state.terminal.isTTY = true;
  state.output.mockImplementation((_fd, bytes) => bytes.length);
});

function messages() {
  return state.output.mock.calls
    .map(call => call[1].toString("utf8"))
    .join("\n");
}

test.each([
  "TRANSACTION_UNCONFIRMED",
  "COMMITTED_DEADLINE_UNCONFIRMED",
])("displays %s directly and never retries", async status => {
  const runtime = { confirm: vi.fn().mockResolvedValue({
    status,
    secret: "DO_NOT_DISCLOSE",
  }) };

  const result = await runOwnerProtectedConfirmation(
    runtime, {}, "SECRET_CREDENTIAL", {}, {}
  );

  expect(runtime.confirm).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ status, ownerActionRequired: true });
  expect(messages()).toContain("OWNER ACTION REQUIRED");
  expect(messages()).toContain("DO NOT RETRY");
  expect(messages()).not.toContain("DO_NOT_DISCLOSE");
  expect(messages()).not.toContain("SECRET_CREDENTIAL");
});

test("missing interactive terminal prevents execution", async () => {
  state.terminal.isTTY = false;
  const runtime = { confirm: vi.fn() };

  await expect(runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).rejects.toThrow("OWNER_INTERACTIVE_TERMINAL_REQUIRED");

  expect(runtime.confirm).not.toHaveBeenCalled();
});

test("unavailable initial display prevents execution", async () => {
  state.output.mockImplementationOnce(() => 0);
  const runtime = { confirm: vi.fn() };

  await expect(runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).rejects.toThrow("OWNER_DISPLAY_UNCONFIRMED");

  expect(runtime.confirm).not.toHaveBeenCalled();
});

test("unexpected failure remains unconfirmed without exposing secrets", async () => {
  const runtime = {
    confirm: vi.fn().mockRejectedValue(new Error("PRIVATE_SECRET")),
  };

  expect(await runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).toEqual({
    status: "TRANSACTION_UNCONFIRMED",
    ownerActionRequired: true,
  });

  expect(runtime.confirm).toHaveBeenCalledTimes(1);
  expect(messages()).not.toContain("PRIVATE_SECRET");
});

test("commissioning uncertainty reaches the owner exactly once", async () => {
  state.commissioning.mockResolvedValue({
    status: "TRANSACTION_UNCONFIRMED",
  });

  expect(await runOwnerInitialCommissioning({}, {})).toEqual({
    status: "TRANSACTION_UNCONFIRMED",
    ownerActionRequired: true,
  });

  expect(state.commissioning).toHaveBeenCalledTimes(1);
  expect(messages()).toContain("OWNER ACTION REQUIRED");
});

test("terminal failure after execution never retries", async () => {
  state.output
    .mockImplementationOnce((_fd, bytes) => bytes.length)
    .mockImplementationOnce(() => { throw new Error("DISPLAY_LOST"); });

  const runtime = {
    confirm: vi.fn().mockResolvedValue({ status: "COMMITTED" }),
  };

  await expect(runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).rejects.toThrow("DISPLAY_LOST");

  expect(runtime.confirm).toHaveBeenCalledTimes(1);
  expect(messages()).toContain("If interrupted, reconcile");
});

test("successful commitment is displayed without an incident", async () => {
  const runtime = {
    confirm: vi.fn().mockResolvedValue({ status: "COMMITTED" }),
  };

  expect(await runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).toEqual({ status: "COMMITTED", ownerActionRequired: false });

  expect(runtime.confirm).toHaveBeenCalledTimes(1);
  expect(messages()).toContain("OWNER OPERATION: COMMITTED");
});

test("unrecognized outcome is never represented as success", async () => {
  const runtime = {
    confirm: vi.fn().mockResolvedValue({ status: "UNKNOWN" }),
  };

  expect(await runOwnerProtectedConfirmation(
    runtime, {}, {}, {}, {}
  )).toEqual({
    status: "TRANSACTION_UNCONFIRMED",
    ownerActionRequired: true,
  });

  expect(runtime.confirm).toHaveBeenCalledTimes(1);
});