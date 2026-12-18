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

describe.skipIf(!db || process.env.A4_MUTATION_TEST !== "1")("Unit B isolated mutation qualification", () => {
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


  it("executes four authenticated credential mutations and preserves rollback", async () => {
    const replacement = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });

    const replacementJwk = replacement.publicKey.export({
      format: "jwk",
    });

    const replacementCose = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(replacementJwk.x, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(replacementJwk.y, "base64url"),
    ]);

    const replacementId = Buffer.from(
      "unit-b-replacement-credential",
    ).toString("base64url");

    const replacementFingerprint = hash(
      JSON.stringify([
        "nrdc-owner-replacement-credential-v1",
        replacementId,
        replacementCose.toString("base64url"),
      ]),
    ).toString("hex");

    const expected = {
      ...scope,
      trustKeyId: keyId,
      incidentId: "unit-b-credential-incident",
      authorizationId: "unit-b-credential-authorization",
      operation: "REPLACE_CREDENTIAL",
      targetId: credentialId,
      replacementFingerprint,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60000,
    };

    const supplied = structuredClone(expected);
    const recoverySignature = signed(supplied);

    const resultReference = hash(
      canonicalOwnerRecoveryAuthorization(expected),
    ).toString("hex");

    let mutationCompleted = false;
    let reciprocityPassed = false;

    await expect(root.$transaction(async tx => {
      await tx.$executeRawUnsafe(
        "SET LOCAL SESSION AUTHORIZATION a4_lab_verifier",
      );

      await stageOwnerRecoveryAuthorization(
        tx,
        expected,
        supplied,
        recoverySignature,
        resultReference,
      );

      await tx.$executeRawUnsafe(
        "RESET SESSION AUTHORIZATION",
      );

      // Laboratory owner invocation only.
      // No execution grant is introduced for the verifier.
      await tx.$executeRaw`
        SELECT public.execute_owner_recovery_credential_mutation(
          ${scope.tenantId},
          ${expected.authorizationId},
          ${replacementId},
          ${replacementCose},
          ${1n}
        )`;

      mutationCompleted = true;

      const evidence = await tx.$queryRaw`
        SELECT "mutationKind", "objectId"
        FROM public."OwnerRecoveryMutationEvidence"
        WHERE "tenantId" = ${scope.tenantId}
          AND "authorizationId" = ${expected.authorizationId}
        ORDER BY "mutationKind"`;

      expect(evidence).toEqual([
        {
          mutationKind: "HISTORICAL_ANCHOR_REVOKED",
          objectId: credentialId,
        },
        {
          mutationKind: "HISTORICAL_CREDENTIAL_REVOKED",
          objectId: credentialId,
        },
        {
          mutationKind: "REPLACEMENT_ANCHOR_CREATED",
          objectId: replacementId,
        },
        {
          mutationKind: "REPLACEMENT_CREDENTIAL_CREATED",
          objectId: replacementId,
        },
      ]);

      const [state] = await tx.$queryRaw`
        SELECT
          (SELECT count(*)::int
           FROM public."FounderWebAuthnCredential"
           WHERE id = ${credentialId}
             AND "revokedAt" IS NOT NULL) AS historical,

          (SELECT count(*)::int
           FROM public."FounderWebAuthnCredential"
           WHERE id = ${replacementId}
             AND "revokedAt" IS NULL) AS replacement,

          (SELECT count(*)::int
           FROM public."AdministratorCredentialAnchor"
           WHERE "credentialId" = ${credentialId}
             AND version = 1
             AND "revokedAt" IS NOT NULL) AS revoked_anchor,

          (SELECT count(*)::int
           FROM public."AdministratorCredentialAnchor"
           WHERE "credentialId" = ${replacementId}
             AND version = 0
             AND "revokedAt" IS NULL) AS replacement_anchor,

          (SELECT count(*)::int
           FROM public."TenantPermissionGrant"
           WHERE state = 'ACTIVE') AS grants`;

      expect(state).toEqual({
        historical: 1,
        replacement: 1,
        revoked_anchor: 1,
        replacement_anchor: 1,
        grants: 1,
      });

      // Test-only evaluation of the specific reciprocal
      // constraint. The unconditional refusal remains intact.
      // Never use this early evaluation in production.

      await tx.$executeRawUnsafe(
        "SET CONSTRAINTS public.owner_recovery_credential_reciprocity IMMEDIATE",
      );

      reciprocityPassed = true;

      throw new Error("UNIT_B_INTENTIONAL_ROLLBACK");

    }, {
      isolationLevel: "Serializable",
      timeout: 15000,
    })).rejects.toThrow("UNIT_B_INTENTIONAL_ROLLBACK");

    expect(mutationCompleted).toBe(true);
    expect(reciprocityPassed).toBe(true);

    const [after] = await root.$queryRaw`
      SELECT
        (SELECT count(*)::int
         FROM public."OwnerRecoveryExecution") AS executions,

        (SELECT count(*)::int
         FROM public."OwnerRecoveryMutationEvidence") AS evidence,

        (SELECT count(*)::int
         FROM public."FounderWebAuthnCredential"
         WHERE id = ${credentialId}
           AND "revokedAt" IS NULL) AS historical,

        (SELECT count(*)::int
         FROM public."FounderWebAuthnCredential"
         WHERE id = ${replacementId}) AS replacement,

        (SELECT count(*)::int
         FROM public."AdministratorCredentialAnchor"
         WHERE "credentialId" = ${credentialId}
           AND version = 0
           AND "revokedAt" IS NULL) AS anchor`;

    expect(after).toEqual({
      executions: 0,
      evidence: 0,
      historical: 1,
      replacement: 0,
      anchor: 1,
    });
  });


  it("restores only the revoked owner permission and preserves history", async () => {
    const historicalId = "initial-permission-manage-v1";
    const revocationReference = "unit-b-historical-revocation";

    const expected = {
      ...scope,
      trustKeyId: keyId,
      incidentId: "unit-b-permission-incident",
      authorizationId: "unit-b-permission-authorization",
      operation: "RESTORE_PERMISSION_MANAGE",
      targetId: historicalId,
      replacementFingerprint: null,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60000,
    };

    const supplied = structuredClone(expected);
    const recoverySignature = signed(supplied);

    const resultReference = hash(
      canonicalOwnerRecoveryAuthorization(expected),
    ).toString("hex");

    const newGrantId = "owner-recovery-" + resultReference;

    let mutationCompleted = false;
    let reciprocityPassed = false;

    // Establish genuine reciprocal historical revocation
    // in a separate transaction from recovery execution.
    // This is synthetic laboratory history only.

    await root.$transaction(async tx => {
      const [time] = await tx.$queryRaw`
        SELECT date_trunc(
          'milliseconds',
          clock_timestamp() AT TIME ZONE 'UTC'
        ) AS observed`;

      const changed = await tx.$executeRaw`
        UPDATE public."TenantPermissionGrant"
        SET state = 'REVOKED',
            version = 1,
            "revokedAt" = ${time.observed},
            "revocationReference" = ${revocationReference}
        WHERE "tenantId" = ${scope.tenantId}
          AND id = ${historicalId}
          AND state = 'ACTIVE'
          AND version = 0`;

      expect(changed).toBe(1);

      await tx.$executeRaw`
        INSERT INTO public."TenantPermissionGrantEvent" (
          "tenantId",
          "grantId",
          version,
          action,
          "operationId",
          "subjectId",
          "evidenceReference",
          "authorityReference",
          "recordedAt"
        ) VALUES (
          ${scope.tenantId},
          ${historicalId},
          1,
          'REVOKE',
          'unit-b-historical-revocation-operation',
          ${scope.memberId},
          ${revocationReference},
          'offline-database-owner-v1',
          ${time.observed}
        )`;
    }, {
      isolationLevel: "Serializable",
      timeout: 10000,
    });

    await expect(root.$transaction(async tx => {
      await tx.$executeRawUnsafe(
        "SET LOCAL SESSION AUTHORIZATION a4_lab_verifier",
      );

      await stageOwnerRecoveryAuthorization(
        tx,
        expected,
        supplied,
        recoverySignature,
        resultReference,
      );

      await tx.$executeRawUnsafe(
        "RESET SESSION AUTHORIZATION",
      );

      const [result] = await tx.$queryRaw`
        SELECT public.execute_owner_recovery_permission_mutation(
          ${scope.tenantId},
          ${expected.authorizationId}
        ) AS grant_id`;

      expect(result.grant_id).toBe(newGrantId);

      mutationCompleted = true;

      const grants = await tx.$queryRaw`
        SELECT id, permission, state, version,
               "memberId", "membershipId"
        FROM public."TenantPermissionGrant"
        WHERE "tenantId" = ${scope.tenantId}
        ORDER BY id`;

      expect(grants).toEqual([
        {
          id: historicalId,
          permission: "permission.manage",
          state: "REVOKED",
          version: 1,
          memberId: scope.memberId,
          membershipId: scope.membershipId,
        },
        {
          id: newGrantId,
          permission: "permission.manage",
          state: "ACTIVE",
          version: 0,
          memberId: scope.memberId,
          membershipId: scope.membershipId,
        },
      ]);

      const events = await tx.$queryRaw`
        SELECT "grantId", version, action,
               "operationId", "subjectId",
               "authorityReference",
               "evidenceReference",
               "transactionMarker"
        FROM public."TenantPermissionGrantEvent"
        WHERE "tenantId" = ${scope.tenantId}
          AND "grantId" = ${newGrantId}`;

      const [marker] = await tx.$queryRaw`
        SELECT pg_current_xact_id()::text AS xid`;

      expect(events).toEqual([{
        grantId: newGrantId,
        version: 0,
        action: "ISSUE",
        operationId: resultReference,
        subjectId: scope.memberId,
        authorityReference: keyId,
        evidenceReference: hash(
          canonicalOwnerRecoveryAuthorization(expected),
        ).toString("hex"),
        transactionMarker: marker.xid,
      }]);

      await tx.$executeRawUnsafe(
        "SET CONSTRAINTS public.tenant_permission_require_event IMMEDIATE",
      );

      await tx.$executeRawUnsafe(
        "SET CONSTRAINTS public.owner_recovery_permission_reciprocity IMMEDIATE",
      );

      reciprocityPassed = true;

      throw new Error("UNIT_B_PERMISSION_INTENTIONAL_ROLLBACK");

    }, {
      isolationLevel: "Serializable",
      timeout: 15000,
    })).rejects.toThrow(
      "UNIT_B_PERMISSION_INTENTIONAL_ROLLBACK",
    );

    expect(mutationCompleted).toBe(true);
    expect(reciprocityPassed).toBe(true);

    const [after] = await root.$queryRaw`
      SELECT
        (SELECT count(*)::int
         FROM public."OwnerRecoveryExecution") AS executions,

        (SELECT count(*)::int
         FROM public."TenantPermissionGrant"
         WHERE state = 'ACTIVE') AS active_grants,

        (SELECT count(*)::int
         FROM public."TenantPermissionGrant"
         WHERE id = ${historicalId}
           AND state = 'REVOKED'
           AND version = 1) AS historical,

        (SELECT count(*)::int
         FROM public."TenantPermissionGrant"
         WHERE id = ${newGrantId}) AS replacement,

        (SELECT count(*)::int
         FROM public."TenantPermissionGrantEvent"
         WHERE "grantId" = ${historicalId}) AS historical_events,

        (SELECT count(*)::int
         FROM public."TenantPermissionGrantEvent"
         WHERE "grantId" = ${newGrantId}) AS replacement_events,

        (SELECT count(*)::int
         FROM public."FounderWebAuthnCredential"
         WHERE "revokedAt" IS NULL) AS active_credentials,

        (SELECT count(*)::int
         FROM public."AdministratorCredentialAnchor"
         WHERE "revokedAt" IS NULL) AS active_anchors`;

    expect(after).toEqual({
      executions: 0,
      active_grants: 0,
      historical: 1,
      replacement: 0,
      historical_events: 2,
      replacement_events: 0,
      active_credentials: 1,
      active_anchors: 1,
    });
  });
});
