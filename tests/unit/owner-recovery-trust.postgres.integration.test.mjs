import { PrismaClient } from "@prisma/client";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  beginOwnerRecoveryRegistration, stageOwnerRecoveryAuthorization,
} from "../../lib/foundation/owner-recovery-trust.ts";
import {
  canonicalOwnerRecoveryAuthorization, ownerRecoveryKeyFingerprint,
} from "../../lib/foundation/owner-recovery-authorization.ts";

const { A4_DB: db, A4_DIR: dir, A4_OID: oid,
  A4_OWNER_PASSWORD: owner, A4_VERIFIER_PASSWORD: verifier } = process.env;
const hash = value => createHash("sha256").update(value).digest();
const scope = { tenantId: "fafo-nation", identityId: "identity", memberId: "member", membershipId: "membership" };
const login = { provider: "synthetic", providerSubject: "founder", tenantId: scope.tenantId };
const authority = { verify: async () => ({ status: "FIRST_FACTOR_VERIFIED", ...login,
  sessionId: "synthetic-session", firstFactorVerifiedAt: new Date(Date.now()-500).toISOString(),
  freshUntil: new Date(Date.now()+30000).toISOString() }) };

describe.skipIf(!db)("A4 disposable PostgreSQL only", () => {
  let root, service, auth, signature, registration, provisioned;
  const credentialId = "bGFi";
  const keys = generateKeyPairSync("ed25519");
  const der = keys.publicKey.export({ format: "der", type: "spki" });
  const keyId = ownerRecoveryKeyFingerprint(der);
  const device = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = device.publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([Buffer.from("a5010203262001215820","hex"),
    Buffer.from(jwk.x,"base64url"), Buffer.from("225820","hex"), Buffer.from(jwk.y,"base64url")]);

  function assertion(challenge) {
    const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge,
      origin: "https://www.fafonationhq.com", crossOrigin: false }));
    const data = Buffer.concat([hash("www.fafonationhq.com"), Buffer.from([5,0,0,0,1])]);
    return { id: credentialId, rawId: credentialId, type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: client.toString("base64url"), authenticatorData: data.toString("base64url"),
        signature: sign("sha256", Buffer.concat([data,hash(client)]), device.privateKey).toString("base64url") } };
  }
  const begin = (factor=authority, client=service) =>
    beginOwnerRecoveryRegistration(client, factor, "lab", credentialId, der);
  const possession = request => sign(null, Buffer.from(request.canonical), keys.privateKey);
  const confirm = request => request.confirm(assertion(request.options.challenge), possession(request));
  const signed = a => sign(null, Buffer.from(canonicalOwnerRecoveryAuthorization(a)), keys.privateKey);
  const stage = (tx, expected=auth, supplied=auth, sig=signature) =>
    stageOwnerRecoveryAuthorization(tx, expected, supplied, sig, "pending-lab-only");
  const count = () => root.$queryRaw`SELECT count(*)::int AS n FROM public."OwnerRecoveryExecution"`;
  const client = (role,password) => new PrismaClient({ log: [], errorFormat: "minimal",
    datasourceUrl: `postgresql://${role}:${password}@127.0.0.1:61349/${db}?schema=public&connection_limit=4` });

  beforeAll(async () => {
    expect(db).toMatch(/^a4_[a-f0-9]{12}$/);
    expect(dir).toMatch(/\/nrdc_a4_[a-f0-9]{12}\/data$/);
    for (const p of [owner,verifier]) expect(/^[a-f0-9]{32}$/.test(p)).toBe(true);
    root = client("a4_lab_owner",owner);
    const [identity] = await root.$queryRaw`SELECT current_database() AS db, current_user::text AS role,
      inet_server_port() AS port, host(inet_server_addr()) AS host, current_setting('data_directory') AS dir,
      oid::text AS oid, (SELECT count(*)::int FROM public."Tenant") AS tenants
      FROM pg_database WHERE datname=current_database()`;
    expect(identity).toEqual({db,role:"a4_lab_owner",port:61349,host:"127.0.0.1",dir,oid,tenants:0});
    await root.$transaction(async tx => {
      const sql = text => tx.$executeRawUnsafe(text);
      await sql("CREATE ROLE a4_lab_verifier LOGIN NOINHERIT PASSWORD '" + verifier + "' VALID UNTIL '" +
        new Date(Date.now()+300000).toISOString() + "'");
      await sql("CREATE ROLE a4_app_base NOLOGIN");
      await sql("CREATE ROLE a4_runtime NOLOGIN INHERIT IN ROLE a4_app_base");
      await sql('GRANT SELECT ON public."Tenant" TO a4_app_base');
      await sql('GRANT SELECT ON public."AuthenticationIdentity", public."FounderWebAuthnCredential", public."AdministratorCredentialAnchor" TO a4_lab_verifier');
      await sql('GRANT SELECT,INSERT ON public."OwnerRecoveryTrust" TO a4_lab_verifier');
      await sql('GRANT INSERT ON public."OwnerRecoveryExecution" TO a4_lab_verifier');
      await sql('CREATE POLICY lab_read ON public."OwnerRecoveryTrust" FOR SELECT TO a4_lab_verifier USING (true)');
      for (const table of ["OwnerRecoveryTrust","OwnerRecoveryExecution"]) {
        await sql(`CREATE POLICY lab_insert ON public."${table}" FOR INSERT TO a4_lab_verifier WITH CHECK (true)`);
      }
      await sql(`INSERT INTO "Tenant" (id,status,"provisioningReference","updatedAt") VALUES ('fafo-nation','ACTIVE','fixture',now())`);
      await sql(`INSERT INTO "User" (id,email,status,"provisioningReference","updatedAt")
        VALUES ('member','owner@example.invalid','ACTIVE','fixture',now()),('other','other@example.invalid','ACTIVE','fixture',now())`);
      await sql(`INSERT INTO "TenantMembership" (id,"memberId","tenantId",status,"provisioningReference","updatedAt")
        VALUES ('membership','member','fafo-nation','ACTIVE','fixture',now())`);
      await sql(`INSERT INTO "CommunityMembershipNumber" ("membershipId","memberId","tenantId") VALUES ('membership','member','fafo-nation')`);
      await sql(`INSERT INTO "AuthenticationIdentity" (id,"memberId",provider,"providerSubject",status,"verifiedAt","verificationReference","updatedAt")
        VALUES ('identity','member','synthetic','founder','ACTIVE',now(),'fixture',now()),
               ('other-id','other','synthetic','other','ACTIVE',now(),'fixture',now())`);
      await tx.$executeRaw`INSERT INTO "FounderWebAuthnCredential" (id,"identityId","membershipId","memberId","tenantId","publicKey",counter)
        VALUES (${credentialId},'identity','membership','member','fafo-nation',${cose},0)`;
      await tx.$executeRaw`INSERT INTO "AdministratorCredentialAnchor" ("tenantId","credentialId","identityId","memberId","membershipId","publicKeySha256","trustedCounter","enrollmentReference")
        VALUES ('fafo-nation',${credentialId},'identity','member','membership',${hash(cose).toString("hex")},0,'fixture')`;
      // Synthetic pre-existing history only. No commissioning or restoration call.
      await sql(`INSERT INTO "TenantPermissionGrant" VALUES ('fafo-nation','initial-permission-manage-v1','member','membership','permission.manage','ACTIVE',0,now(),'fixture',NULL,NULL)`);
      await sql(`INSERT INTO "TenantPermissionGrantEvent" ("tenantId","grantId",version,action,"operationId","subjectId","evidenceReference","authorityReference","recordedAt")
        VALUES ('fafo-nation','initial-permission-manage-v1',0,'ISSUE','initial-administrator-commissioning-v1','member','fixture','offline-database-owner-v1',now())`);
    });
    provisioned = true;
    service = client("a4_lab_verifier",verifier);
  });
  afterAll(async () => {
    await service?.$disconnect();
    if (provisioned) await root.$executeRawUnsafe("ALTER ROLE a4_lab_verifier NOLOGIN PASSWORD NULL");
    await root?.$disconnect();
  });
  async function runtime(work) {
    return root.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE a4_runtime");
      return work(tx);
    });
  }

  it("checks inherited table, column, function and owner privileges and forced RLS", async () => {
    const [acl] = await runtime(tx => tx.$queryRaw`
      SELECT has_table_privilege('public."Tenant"','SELECT') AS inherited,
        bool_and(c.relrowsecurity AND c.relforcerowsecurity
          AND NOT pg_has_role(c.relowner,'MEMBER')
          AND NOT has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          AND NOT has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) AS denied,
        (SELECT count(*)::int FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
         AND p.proname LIKE '%owner_recovery%' AND NOT has_function_privilege(p.oid,'EXECUTE')) AS functions,
        (SELECT count(*)::int FROM pg_default_acl) AS defaults
      FROM pg_class c WHERE c.oid IN ('public."OwnerRecoveryTrust"'::regclass,'public."OwnerRecoveryExecution"'::regclass)`);
    expect(acl).toEqual({ inherited:true, denied:true, functions:3, defaults:0 });
  });
  it("rejects ordinary runtime writes, revocation and protected calls", async () => {
    for (const statement of [
      'INSERT INTO "OwnerRecoveryTrust" DEFAULT VALUES',
      'INSERT INTO "OwnerRecoveryExecution" DEFAULT VALUES',
      'UPDATE "OwnerRecoveryTrust" SET "revokedAt"=now()',
      'DELETE FROM "OwnerRecoveryExecution"', 'SELECT public.lock_owner_recovery_scope()',
    ]) await expect(runtime(tx => tx.$executeRawUnsafe(statement))).rejects.toThrow(/42501/);
    await expect(runtime(tx => begin(authority,tx))).rejects.toThrow("RECOVERY_TRUST_DENIED");
  });
  it("denies missing first factor and substituted owner assertion", async () => {
    await expect(begin({verify:async()=>({status:"DENIED"})})).rejects.toThrow("RECOVERY_TRUST_DENIED");
    const req = await begin();
    await expect(req.confirm(assertion((await begin()).options.challenge),possession(req))).rejects.toThrow();
    await expect(confirm(req)).rejects.toThrow("RECOVERY_TRUST_DENIED");
  });
  it("requires proof of the selected key", async () => {
    const req = await begin();
    await expect(req.confirm(assertion(req.options.challenge),Buffer.alloc(64))).rejects.toThrow("RECOVERY_TRUST_DENIED");
  });
  const invalid = (tx, tenant, identity) => tx.$executeRaw`
    INSERT INTO "OwnerRecoveryTrust" ("tenantId","identityId","memberId","membershipId","trustKeyId","publicKeyDer",
      "credentialId","previousCounter","verifiedCounter","registrationReference","registrationEvidence")
    VALUES (${tenant},${identity},'member','membership',${keyId},${der},${credentialId},0,1,'bad',
      '{"canonical":"invalid","assertion":{},"possession":"invalid"}')`;
  it("rejects a different member's identity and another tenant", async () => {
    await expect(invalid(root,scope.tenantId,"other-id")).rejects.toThrow(/23503|Inactive recovery owner/);
    await expect(invalid(root,"other","identity")).rejects.toThrow(/23503|Invalid recovery boundary/);
  });
  it("rejects suspended founder and inactive grant under lock", async () => {
    await expect(root.$transaction(async tx => {
      await tx.$executeRaw`UPDATE "User" SET status='SUSPENDED',"suspensionEffectiveAt"=now(),"suspensionReason"='lab' WHERE id='member'`;
      await invalid(tx,scope.tenantId,"identity");
    })).rejects.toThrow(/Inactive recovery owner/);
    await expect(root.$transaction(async tx => {
      await tx.$executeRaw`UPDATE "TenantPermissionGrant" SET state='REVOKED', version=1,"revokedAt"=now(),"revocationReference"='test'`;
      await invalid(tx,scope.tenantId,"identity");
    })).rejects.toThrow(/Founder grant required/);
  });
  it("registers once with live founder scope, WebAuthn and Ed25519 possession", async () => {
    registration = await begin();
    expect(await confirm(registration)).toBe(registration.reference);
    await expect(confirm(registration)).rejects.toThrow("RECOVERY_TRUST_DENIED");
    const [row] = await root.$queryRaw`SELECT "trustKeyId","registrationReference","verifiedCounter" FROM "OwnerRecoveryTrust"`;
    expect(row).toEqual({trustKeyId:keyId,registrationReference:registration.reference,verifiedCounter:1n});
    auth = { ...scope, trustKeyId:keyId, incidentId:"lab-incident", authorizationId:"lab-nonce",
      operation:"REPLACE_CREDENTIAL", targetId:credentialId, replacementFingerprint:"a".repeat(64),
      issuedAt:Date.now(), expiresAt:Date.now()+60000 };
    signature = signed(auth);
  });
  it("preserves trust history and rejects substitution", async () => {
    await expect(root.$executeRaw`UPDATE "OwnerRecoveryTrust" SET "publicKeyDer"=decode('00','hex')`).rejects.toThrow(/Invalid recovery trust transition/);
    await expect(root.$executeRaw`DELETE FROM "OwnerRecoveryTrust"`).rejects.toThrow(/immutable/);
    await expect(service.$executeRaw`UPDATE "OwnerRecoveryTrust" SET "revokedAt"=now()`).rejects.toThrow(/42501/);
  });
  it("rejects substituted signature, scope mismatch and expired authorization", async () => {
    const expired = {...auth,issuedAt:auth.issuedAt-5000,expiresAt:auth.issuedAt-1000};
    for (const args of [[auth,auth,Buffer.alloc(64)], [{...auth,incidentId:"wrong"},auth,signature],
      [expired,expired,signed(expired)]]) {
      await expect(service.$transaction(tx=>stage(tx,...args))).rejects.toThrow("RECOVERY_TRUST_DENIED");
    }
  });
  it("checks stored canonical fields independently of digest", async () => {
    const text = canonicalOwnerRecoveryAuthorization(auth);
    await expect(root.$executeRaw`INSERT INTO "OwnerRecoveryExecution" ("tenantId","identityId","memberId","membershipId",
      "trustKeyId","incidentId","authorizationId","operation","targetId","replacementFingerprint","authorizationCanonical",
      "authorizationDigest","authorizationSignature","issuedAt","expiresAt","resultReference")
      VALUES ('fafo-nation','identity','member','membership',${keyId},'wrong','lab-nonce','REPLACE_CREDENTIAL',${credentialId},
        ${auth.replacementFingerprint},${text},${hash(text).toString("hex")},${signature},${new Date(auth.issuedAt)},${new Date(auth.expiresAt)},'lab')`)
      .rejects.toThrow(/23514/);
  });
  it("blocks duplicate staging within a transaction", async () => {
    await expect(service.$transaction(async tx => {
      await stage(tx);
      await stage(tx);
    })).rejects.toThrow(/23505/);
  });
  it("serializes competing consumption and rolls back on interruption", async () => {
    await expect(service.$transaction(async tx => {
      await stage(tx);
      await expect(service.$transaction(async other => {
        await other.$executeRawUnsafe("SET LOCAL lock_timeout='200ms'");
        await stage(other);
      })).rejects.toThrow(/55P03/);
      throw new Error("LAB_INTERRUPTION");
    })).rejects.toThrow("LAB_INTERRUPTION");
    expect(await count()).toEqual([{n:0}]);
  });
  it("rejects historical execution edits even within the staging transaction", async () => {
    for (const sql of ['UPDATE "OwnerRecoveryExecution" SET "resultReference"=\'other\'','DELETE FROM "OwnerRecoveryExecution"']) {
      await expect(root.$transaction(async tx => {
        await tx.$executeRawUnsafe("SET LOCAL SESSION AUTHORIZATION a4_lab_verifier");
        await stage(tx);
        await tx.$executeRawUnsafe("RESET SESSION AUTHORIZATION");
        await tx.$executeRawUnsafe(sql);
      })).rejects.toThrow(/Recovery execution history is immutable/);
    }
  });
  it("refuses a standalone commit and leaves no execution record", async () => {
    let staged = false;
    await expect(service.$transaction(async tx => {
      await stage(tx);
      staged = true;
    })).rejects.toThrow();
    expect(staged).toBe(true);
    expect(await count()).toEqual([{n:0}]);
  });
  it("preserves original enrollment, anchor, grant and reciprocal issuance history", async () => {
    const [state] = await root.$queryRaw`SELECT
      (SELECT count(*)::int FROM "FounderWebAuthnCredential" WHERE "revokedAt" IS NULL) AS devices,
      (SELECT count(*)::int FROM "AdministratorCredentialAnchor" WHERE "revokedAt" IS NULL AND "trustedCounter"=1) AS anchors,
      (SELECT count(*)::int FROM "TenantPermissionGrant" WHERE state='ACTIVE') AS grants,
      (SELECT count(*)::int FROM "TenantPermissionGrantEvent" WHERE "operationId"='initial-administrator-commissioning-v1') AS events`;
    expect(state).toEqual({devices:1,anchors:1,grants:1,events:1});
  });
  it("rejects revoked trust and irreversible revocation changes", async () => {
    await root.$executeRaw`UPDATE "OwnerRecoveryTrust" SET "revokedAt"=now(),"revocationReference"='test-only'`;
    await expect(service.$transaction(tx=>stage(tx))).rejects.toThrow("RECOVERY_TRUST_DENIED");
    await expect(root.$executeRaw`UPDATE "OwnerRecoveryTrust" SET "revokedAt"=null,"revocationReference"=null`).rejects.toThrow(/Invalid recovery trust transition/);
  });
});
