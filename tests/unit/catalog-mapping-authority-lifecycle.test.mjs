import { test, expect } from "vitest";
import {
  mappingAuthorityNextState,
  mappingAuthorityRequiresFreshApproval,
} from "../../lib/catalog/mapping-authority-lifecycle.ts";

const actions = [
  "ESTABLISH",
  "INVALIDATE",
  "REACTIVATE",
  "SUPERSEDE",
  "WITHDRAW",
];

const matrix = [
  [undefined, ["ACTIVE", undefined, undefined, undefined, undefined]],
  ["ACTIVE", [undefined, "INVALIDATED", undefined, "SUPERSEDED", "WITHDRAWN"]],
  ["INVALIDATED", [undefined, undefined, "ACTIVE", "SUPERSEDED", "WITHDRAWN"]],
  ["SUPERSEDED", [undefined, undefined, undefined, undefined, undefined]],
  ["WITHDRAWN", [undefined, undefined, undefined, undefined, undefined]],
];

for (const [state, expected] of matrix) {
  actions.forEach((action, index) => {
    test(`${state ?? "ABSENT"} / ${action}`, () => {
      expect(mappingAuthorityNextState(state, action)).toBe(expected[index]);
    });
  });
}

for (const action of actions) {
  test(`fresh approval requirement: ${action}`, () => {
    expect(mappingAuthorityRequiresFreshApproval(action)).toBe(
      ["ESTABLISH", "REACTIVATE", "SUPERSEDE"].includes(action),
    );
  });
}