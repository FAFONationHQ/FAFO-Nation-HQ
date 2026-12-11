import { describe, expect, it, vi } from "vitest";
import { bindFounderProviderSession } from "../../lib/community/founder-provider-session.ts";

const fixture = (overrides = {}) => ({
  loaded: true,
  signedIn: true,
  sessionId: "sess_test",
  userId: "user_test",
  sessionUserId: "user_test",
  sessionStatus: "active",
  impersonated: false,
  readToken: vi.fn(async () => "header.payload.signature"),
  ...overrides,
});

describe("provider session binding", () => {
  it.each([
    {loaded:false}, {signedIn:false},
    {sessionId:null}, {sessionId:""},
    {userId:null}, {userId:""},
    {sessionUserId:"user_other"},
    {sessionStatus:"revoked"}, {sessionStatus:"ended"},
    {sessionStatus:"pending"}, {impersonated:true},
    {readToken:null},
  ])("rejects invalid session %#", value => {
    expect(bindFounderProviderSession(fixture(value))).toBeNull();
  });

  it("isolates session identities", () => {
    expect(bindFounderProviderSession(fixture()).sessionKey)
      .not.toBe(bindFounderProviderSession(
        fixture({sessionId:"sess_other"})
      ).sessionKey);
  });

  it("reads fresh credentials on demand", async () => {
    const f = fixture();
    const s = bindFounderProviderSession(f);
    expect(f.readToken).not.toHaveBeenCalled();
    await s.getToken();
    await s.getToken();
    expect(f.readToken).toHaveBeenCalledTimes(2);
  });

  it("fails closed on provider error", async () => {
    const f = fixture({readToken:vi.fn(async () => {throw new Error();})});
    expect(await bindFounderProviderSession(f).getToken()).toBeNull();
  });
});