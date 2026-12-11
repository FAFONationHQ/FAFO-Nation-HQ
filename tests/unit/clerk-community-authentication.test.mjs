import { describe, it, expect, vi } from "vitest";
import {
  createCommunityAuthenticationAuthority,
  createClerkCommunityDevelopmentAuthority
} from "../../lib/foundation/clerk-community-authentication.ts";

function fixture() {
  const now = Math.floor(Date.now()/1000);

  const config = {
    issuer:"https://test.clerk.accounts.dev",
    authorizedParties:["http://localhost:3000"],
    maximumTokenLifetimeSeconds:120
  };

  const claims = {
    iss:config.issuer,
    azp:config.authorizedParties[0],
    v:2,
    sub:"user_test",
    sid:"sess_test",
    iat:now-1,
    nbf:now-1,
    exp:now+59,
    fva:[0,-1]
  };

  const user = {
    id:claims.sub,
    banned:false,
    locked:false,
    primaryEmailAddressId:"idn_test",
    emailAddresses:[{
      id:"idn_test",
      emailAddress:"test@example.invalid",
      verification:{status:"verified"}
    }]
  };

  const session = {
    id:claims.sid,
    userId:claims.sub,
    status:"active",
    actor:null
  };

  const transport = {
    verifyToken:vi.fn(async()=>({status:"VERIFIED",claims})),
    readSession:vi.fn(async()=>session)
  };

  const users = { getUser:vi.fn(async()=>user) };

  const authority = createCommunityAuthenticationAuthority(
    transport,users,config
  );

  return { claims,user,session,transport,users,authority,config };
}

describe("community authentication boundary",()=>{
  it("accepts ordinary first factor and only returns registration evidence",async()=>{
    const f=fixture();
    const r=await f.authority.verify("synthetic-token");

    expect(r.status).toBe("VERIFIED");

    expect(r.evidence.assertion).toMatchObject({
      actorKind:"HUMAN",
      purpose:"CUSTOMER_AUTHENTICATION",
      provider:"clerk",
      providerSubject:"user_test",
      verifiedEmail:true
    });

    expect(r.evidence.verifiedEmail).toBe("test@example.invalid");

    expect(Object.keys(r.evidence).sort())
      .toEqual(["assertion","freshUntil","verifiedEmail"]);

    expect(JSON.stringify(r)).not.toContain("synthetic-token");
    expect(f.transport.readSession).toHaveBeenCalledWith("sess_test");
  });

  it.each([
    ["wrong issuer",f=>f.claims.iss="https://other.invalid"],
    ["wrong origin",f=>f.claims.azp="https://other.invalid"],
    ["actor claim",f=>f.claims.act={}],
    ["pending session claim",f=>f.claims.sts="pending"],
    ["expired token",f=>f.claims.exp=f.claims.iat],
    ["missing first factor",f=>f.claims.fva=[-1,-1]],
    ["invalid second factor",f=>f.claims.fva=[0,-2]],
    ["unverified primary email",f=>f.user.emailAddresses[0].verification.status="unverified"],
    ["wrong primary email",f=>f.user.primaryEmailAddressId="idn_other"],
    ["duplicate primary email",f=>f.user.emailAddresses.push(f.user.emailAddresses[0])],
    ["banned user",f=>f.user.banned=true],
    ["locked user",f=>f.user.locked=true],
    ["wrong user",f=>f.user.id="user_other"],
    ["revoked live session",f=>f.session.status="revoked"],
    ["wrong session",f=>f.session.id="sess_other"],
    ["wrong session owner",f=>f.session.userId="user_other"],
    ["impersonated session",f=>f.session.actor={}]
  ])("rejects %s",async(_name,change)=>{
    const f=fixture();
    change(f);
    expect(await f.authority.verify("synthetic-token"))
      .toEqual({status:"DENIED"});
  });

  it("fails closed when signature is rejected",async()=>{
    const f=fixture();
    f.transport.verifyToken.mockResolvedValue({status:"DENIED"});

    expect(await f.authority.verify("synthetic-token"))
      .toEqual({status:"DENIED"});

    expect(f.users.getUser).not.toHaveBeenCalled();
  });

  it("fails closed when live provider is unavailable",async()=>{
    const f=fixture();
    f.transport.readSession.mockRejectedValue(new Error("offline"));

    expect(await f.authority.verify("synthetic-token"))
      .toEqual({status:"UNAVAILABLE"});
  });

  it("fails closed on absent configuration or production key",async()=>{
    expect(await createCommunityAuthenticationAuthority().verify("token"))
      .toEqual({status:"UNAVAILABLE"});

    expect(await createClerkCommunityDevelopmentAuthority({
      environment:"development",
      secretKey:"sk_live_fake"
    }).verify("token"))
      .toEqual({status:"UNAVAILABLE"});
  });

  it("rechecks live session for every verification",async()=>{
    const f=fixture();

    expect((await f.authority.verify("token")).status)
      .toBe("VERIFIED");

    f.session.status="revoked";

    expect((await f.authority.verify("token")).status)
      .toBe("DENIED");

    expect(f.transport.readSession).toHaveBeenCalledTimes(2);
  });
});