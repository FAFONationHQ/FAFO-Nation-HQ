import {
  deriveAdministratorContextSnapshot,
} from "../../lib/foundation/administrator-context-binding.ts";
import {
  deriveAdministratorOperationChallenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";
import {
  issueProtectedAdministratorProof,
  verifyProtectedAdministratorAssertion,
} from "../../lib/foundation/administrator-operation-webauthn.ts";
import {
  beginEnrollmentFirstRecovery,
} from "../../lib/foundation/owner-recovery-enrollment-first.ts";

import {
  executeCredentialRecoveryInLaboratory,
  executePermissionRecoveryInLaboratory,
  reconcileOwnerRecoveryInLaboratory,
} from "../../lib/foundation/owner-recovery-transaction-boundary.ts";

import { PrismaClient } from "@prisma/client";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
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

const b64 = value =>
  Buffer.from(value).toString("base64url");

const origin = "https://www.fafonationhq.com";
const rpID = "www.fafonationhq.com";

function replacementDevice() {
  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const jwk = keys.publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([
    Buffer.from("a5010203262001215820", "hex"),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from("225820", "hex"),
    Buffer.from(jwk.y, "base64url"),
  ]);

  return {
    keys,
    cose,
    id: b64(randomBytes(32)),
  };
}

function cborBytes(bytes) {
  if (bytes.length < 24) {
    return Buffer.concat([
      Buffer.from([0x40 + bytes.length]),
      bytes,
    ]);
  }

  if (bytes.length <= 255) {
    return Buffer.concat([
      Buffer.from([0x58, bytes.length]),
      bytes,
    ]);
  }

  throw new Error("Unexpected synthetic fixture length");
}

function clientData(type, challenge, actualOrigin = origin) {
  return Buffer.from(JSON.stringify({
    type,
    challenge,
    origin: actualOrigin,
    crossOrigin: false,
  }));
}

function replacementRegistration(d, challenge, overrides = {}) {
  const client = clientData(
    "webauthn.create",
    overrides.challenge ?? challenge,
    overrides.origin ?? origin,
  );

  const id = Buffer.from(d.id, "base64url");
  const counter = Buffer.alloc(4);
  const idLength = Buffer.alloc(2);

  counter.writeUInt32BE(overrides.counter ?? 0);
  idLength.writeUInt16BE(id.length);

  const authData = Buffer.concat([
    hash(overrides.rpID ?? rpID),
    Buffer.from([overrides.flags ?? 0x45]),
    counter,
    Buffer.alloc(16),
    idLength,
    id,
    d.cose,
  ]);

  // CBOR: { fmt: "none", attStmt: {}, authData: bytes }
  const attestationObject = Buffer.concat([
    Buffer.from("a363666d74646e6f6e656761747453746d74a0686175746844617461", "hex"),
    cborBytes(authData),
  ]);

  return {
    id: d.id,
    rawId: d.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64(client),
      attestationObject: b64(attestationObject),
      transports: ["internal"],
    },
  };
}

function replacementAssertion(d, challenge, overrides = {}) {
  const client = clientData(
    "webauthn.get",
    overrides.challenge ?? challenge,
    overrides.origin ?? origin,
  );

  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(overrides.counter ?? 1);

  const authData = Buffer.concat([
    hash(overrides.rpID ?? rpID),
    Buffer.from([overrides.flags ?? 0x05]),
    counter,
  ]);

  const signature = sign(
    "sha256",
    Buffer.concat([authData, hash(client)]),
    overrides.signingKey ?? d.keys.privateKey,
  );

  if (overrides.corruptSignature) {
    signature[signature.length - 1] ^= 1;
  }

  return {
    id: d.id,
    rawId: d.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64(client),
      authenticatorData: b64(authData),
      signature: b64(signature),
    },
  };
}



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



  it("commits signed permission restoration through the integrated boundary", async () => {
    const historicalId = "initial-permission-manage-v1";
    const revocationReference = "wb76-historical-revocation";

    await root.$transaction(async tx => {
      const [time] = await tx.$queryRaw`
        SELECT date_trunc(
          'milliseconds', clock_timestamp() AT TIME ZONE 'UTC'
        ) AS observed`;

      const changed = await tx.$executeRaw`
        UPDATE public."TenantPermissionGrant"
        SET state = 'REVOKED', version = 1,
            "revokedAt" = ${time.observed},
            "revocationReference" = ${revocationReference}
        WHERE "tenantId" = ${scope.tenantId}
          AND id = ${historicalId}
          AND state = 'ACTIVE'
          AND version = 0`;

      expect(changed).toBe(1);

      await tx.$executeRaw`
        INSERT INTO public."TenantPermissionGrantEvent" (
          "tenantId", "grantId", version, action,
          "operationId", "subjectId", "evidenceReference",
          "authorityReference", "recordedAt"
        ) VALUES (
          ${scope.tenantId}, ${historicalId}, 1, 'REVOKE',
          'wb76-historical-revocation-operation',
          ${scope.memberId}, ${revocationReference},
          'offline-database-owner-v1', ${time.observed}
        )`;
    }, { isolationLevel: "Serializable", timeout: 10000 });

    let expected = {
      ...scope,
      trustKeyId: keyId,
      incidentId: "wb76-permission-incident",
      authorizationId: "wb76-permission-authorization",
      operation: "RESTORE_PERMISSION_MANAGE",
      targetId: historicalId,
      replacementFingerprint: null,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60000,
    };

    let sig = signed(expected);
    let reference =
      hash(canonicalOwnerRecoveryAuthorization(expected)).toString("hex");

    const reader = client("a4_lab_owner", owner);

    try {
      const absent = await reconcileOwnerRecoveryInLaboratory(reader, expected);
      expect(absent.status).toBe("TRANSACTION_UNCONFIRMED");

      // Direct verifier invocation remains prohibited.
      await expect(service.$queryRaw`
        SELECT public.execute_owner_recovery_permission_mutation(
          ${scope.tenantId}, ${expected.authorizationId}
        )
      `).rejects.toThrow();

      const badSignature = Buffer.from(sig);
      badSignature[0] ^= 1;

      await executePermissionRecoveryInLaboratory(
        root, expected, expected, badSignature,
      );

      const denied = await reconcileOwnerRecoveryInLaboratory(reader, expected);
      expect(denied.status).toBe("TRANSACTION_UNCONFIRMED");

      const [none] = await reader.$queryRaw`
        SELECT count(*)::int AS n
        FROM public."OwnerRecoveryExecution"`;

      expect(none.n).toBe(0);

      const competitor = {
        ...expected,
        authorizationId: "wb80-competing-permission-authorization",
        incidentId: "wb80-competing-permission-incident",
      };

      const competingSignature = signed(competitor);
      const concurrentClient = client("a4_lab_owner", owner);

      try {
        const results = await Promise.all([
          executePermissionRecoveryInLaboratory(
            root, expected, expected, sig,
          ),
          executePermissionRecoveryInLaboratory(
            concurrentClient, competitor, competitor, competingSignature,
          ),
        ]);

        for (const result of results) {
          expect(result.authorityConferred).toBe(false);
          expect(result.automaticRetryAllowed).toBe(false);
        }

        const durableResults = await Promise.all([
          reconcileOwnerRecoveryInLaboratory(reader, expected),
          reconcileOwnerRecoveryInLaboratory(reader, competitor),
        ]);

        const committed = durableResults
          .map((result,index) => ({result,index}))
          .filter(({result}) =>
            result.status === "COMMITTED_DEADLINE_UNCONFIRMED");

        expect(committed).toHaveLength(1);

        const loser = committed[0].index === 0
          ? competitor
          : expected;

        const [loserState] = await reader.$queryRaw`
          SELECT count(*)::int AS n
          FROM public."OwnerRecoveryExecution"
          WHERE "authorizationId" = ${loser.authorizationId}`;

        expect(loserState.n).toBe(0);

        if (committed[0].index === 1) {
          expected = competitor;
          sig = competingSignature;
        }

        reference = hash(
          canonicalOwnerRecoveryAuthorization(expected)
        ).toString("hex");

        console.info("WB80_DISTINCT_COMPETING_RECOVERY_SINGLE_COMMIT_PASS");
      } finally {
        await concurrentClient.$disconnect();
      }

      const durable = await reconcileOwnerRecoveryInLaboratory(reader, expected);
      expect(durable.status).toBe("COMMITTED_DEADLINE_UNCONFIRMED");
      expect(durable.authorityConferred).toBe(false);

      const [state] = await reader.$queryRaw`
        SELECT
          (SELECT count(*)::int FROM public."TenantPermissionGrant"
           WHERE id = ${historicalId} AND state = 'REVOKED') AS historical,
          (SELECT count(*)::int FROM public."TenantPermissionGrant"
           WHERE id = ${"owner-recovery-" + reference}
             AND permission = 'permission.manage'
             AND state = 'ACTIVE') AS replacement,
          (SELECT count(*)::int FROM public."TenantPermissionGrant"
           WHERE state = 'ACTIVE') AS active`;

      expect(state).toEqual({
        historical: 1, replacement: 1, active: 1,
      });

      const [lineage] = await reader.$transaction(async tx =>
        tx.$queryRaw`
          SELECT public.validate_owner_permission_lineage(
            ${scope.tenantId}, ${scope.memberId},
            ${scope.membershipId}, ${"owner-recovery-" + reference}
          ) AS valid
        `, { isolationLevel: "Serializable" });

      expect(lineage.valid).toBe(true);

      // Explicit adversarial replay, not automatic retry.
      await executePermissionRecoveryInLaboratory(
        root, expected, expected, sig,
      );

      const [count] = await reader.$queryRaw`
        SELECT count(*)::int AS n
        FROM public."OwnerRecoveryExecution"`;

      expect(count.n).toBe(1);

      console.info("WB76_PERMISSION_DURABLE_RECONCILIATION_PASS");
    } finally {
      await reader.$disconnect();
    }
  });

  async function accessChallenge(d, label) {
    const [state] = await root.$queryRaw`
      SELECT a."trustedCounter", g.id AS "grantId", g."issuedAt"
      FROM public."AdministratorCredentialAnchor" a
      JOIN public."TenantPermissionGrant" g
        ON g."tenantId" = a."tenantId"
        AND g."memberId" = a."memberId"
        AND g."membershipId" = a."membershipId"
      WHERE a."credentialId" = ${d.id}
        AND a."revokedAt" IS NULL
        AND g.permission = 'permission.manage'
        AND g.state = 'ACTIVE'`;

    const at = new Date().toISOString();
    const until = new Date(Date.now() + 25000).toISOString();

    const admin = {
      ...scope,
      permission: "permission.manage",
      evaluatedAt: at,
      session: {
        status: "VERIFIED", actorKind: "HUMAN",
        provider: "synthetic", providerSubject: "founder",
        sessionId: "wb82-session-" + label,
        authorityId: "wb82-session-authority",
        authorityVersion: 1,
        verificationReference: "wb82-verification",
        authenticatedAt: at, verifiedAt: at, freshUntil: until,
        binding: {
          credentialFingerprint: hash("wb82-" + label).toString("hex"),
          evaluatedAt: at,
        },
      },
      grant: {
        status: "GRANTED",
        authorityId: "wb82-permission-authority",
        authorityVersion: 1,
        grantId: state.grantId,
        grantVersion: 0,
        effectiveAt: state.issuedAt.toISOString(),
        freshUntil: until,
        binding: {
          tenantId: scope.tenantId,
          memberId: scope.memberId,
          membershipId: scope.membershipId,
          permission: "permission.manage",
          evaluatedAt: at,
        },
      },
    };

    const operation = {
      tenantId: scope.tenantId,
      memberId: scope.memberId,
      membershipId: scope.membershipId,
      permission: "catalog.operate",
      grantId: "wb82-grant-" + label,
      operationId: "wb82-operation-" + label,
      action: "ISSUE",
      expectedVersion: null,
    };

    const anchor = {
      ...scope, credentialId: d.id,
      publicKeySha256: hash(d.cose).toString("hex"),
      version: 0, revokedAt: null,
    };

    const credential = {
      ...scope, id: d.id,
      publicKey: new Uint8Array(d.cose),
      revokedAt: null,
    };

    const trustedCounter = Number(state.trustedCounter);
    const retained = deriveAdministratorContextSnapshot(operation, admin);

    const binding = deriveAdministratorOperationChallenge(
      operation, admin, anchor, credential,
      randomBytes(32).toString("hex"),
    );

    const [row] = await root.$queryRaw`
      INSERT INTO public."AdministratorOperationChallenge" (
        "challenge","nonce","operationCanonical","operationFingerprint",
        "contextCanonical","contextFingerprint","tenantId","identityId",
        "memberId","membershipId","credentialId","publicKeySha256",
        "credentialAnchorVersion","trustedCounter","policyVersion",
        "sessionId","administratorGrantId","administratorGrantVersion",
        "sessionEvaluatedAt","sessionAuthenticatedAt","sessionVerifiedAt",
        "sessionFreshUntil","permissionEffectiveAt","permissionEvaluatedAt",
        "permissionFreshUntil","evidenceEvaluatedAt","issuedAt","expiresAt"
      ) VALUES (
        ${binding.challenge},${binding.nonce},
        ${retained.operationCanonical},${retained.operationFingerprint},
        ${retained.contextCanonical},${retained.contextFingerprint},
        ${scope.tenantId},${scope.identityId},${scope.memberId},
        ${scope.membershipId},${d.id},${anchor.publicKeySha256},
        0,${BigInt(trustedCounter)},1,
        ${admin.session.sessionId},${state.grantId},0,
        ${new Date(at)},${new Date(at)},${new Date(at)},
        ${new Date(until)},${state.issuedAt},${new Date(at)},
        ${new Date(until)},${new Date(at)},now(),${new Date(until)}
      )
      RETURNING "issuedAt","expiresAt"`;

    const context = {
      retained, binding, trustedCounter, consumedAt: null,
      lifetime: {
        issuedAt: row.issuedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      },
    };

    const current = { anchor, credential, trustedCounter };

    const response = replacementAssertion(d, binding.challenge, {
      counter: trustedCounter + 1,
    });

    let freshCalls = 0;

    async function freshEvidence() {
      freshCalls++;
      const fresh = structuredClone(admin);
      const now = new Date().toISOString();
      fresh.evaluatedAt = now;
      fresh.session.verifiedAt = now;
      fresh.session.binding.evaluatedAt = now;
      fresh.grant.binding.evaluatedAt = now;
      fresh.session.verificationReference = "wb82-fresh-verification";
      fresh.session.binding.credentialFingerprint =
        hash("wb82-fresh-" + label).toString("hex");
      return fresh;
    }

    return {
      context, current, response, freshEvidence, admin,
      freshCalls: () => freshCalls,
    };
  }

  async function persistAccessProof(request) {
    const [receipt] = await root.$transaction(tx => tx.$queryRaw`
      SELECT * FROM public.persist_administrator_operation_proof(
        ${request.challenge},${request.operationFingerprint},
        ${request.contextFingerprint},${BigInt(request.previousCounter)},
        ${BigInt(request.newCounter)},${request.proofId},
        ${request.secretDigest},${new Date(request.verifiedAt)},
        ${new Date(request.freshUntil)}
      )
    `, { isolationLevel: "Serializable" });

    return {
      proofId: receipt.proofId,
      issuedAt: receipt.issuedAt.toISOString(),
      expiresAt: receipt.expiresAt.toISOString(),
    };
  }

  async function accessProof(f) {
    return issueProtectedAdministratorProof(
      f.context, f.current, f.response,
      f.freshEvidence, persistAccessProof,
    );
  }

  function lockAccessProof(tx, proof, f) {
    return tx.$queryRaw`
      SELECT public.lock_administrator_operation_proof(
        ${proof.proofId},${proof.secret},
        ${f.context.retained.operationCanonical},
        ${f.admin.session.sessionId}
      ) AS canonical`;
  }

  it("commits genuine enrollment-first credential recovery and reconciles durable evidence", async () => {

    const historicalDevice = { keys: device, cose, id: credentialId };

    const oldAccess = await accessChallenge(historicalDevice, "historical-proof");
    const oldProof = await accessProof(oldAccess);

    expect(oldProof.status).toBe("PROOF_PERSISTED");

    const pending = await accessChallenge(historicalDevice, "historical-challenge");

    const verifiedPending = await verifyProtectedAdministratorAssertion(
      pending.context, pending.current, pending.response, pending.freshEvidence,
    );

    const ceremony = await beginEnrollmentFirstRecovery({
      ...scope,
      trustKeyId: keyId,
      incidentId: "wb76-credential-incident",
      authorizationId: "wb76-credential-authorization",
      operation: "REPLACE_CREDENTIAL",
      targetId: credentialId,
    }, der, cose);

    const replacement = replacementDevice();

    const enrollment = await ceremony.confirmEnrollment(
      replacementRegistration(replacement, ceremony.options.challenge),
    );

    const expected = enrollment.expected;

    const possession = await enrollment.confirmAuthorization(
      expected, signed(expected),
    );

    const evidence = await possession.confirmPossession(
      replacementAssertion(replacement, possession.options.challenge),
    );

    const reader = client("a4_lab_owner", owner);

    try {
      const forged = await executeCredentialRecoveryInLaboratory(
        root, expected, structuredClone(evidence),
      );

      expect(forged.status).toBe("REJECTED");

      const recoveryClient = client("a4_lab_owner", owner);
      let recoveryPromise;

      try {
        await root.$transaction(async tx => {
          const [holder] = await tx.$queryRaw`
            SELECT pg_backend_pid() AS pid`;

          const [locked] = await lockAccessProof(tx, oldProof, oldAccess);

          expect(locked.canonical).toBe(
            oldAccess.context.retained.operationCanonical,
          );

          recoveryPromise = executeCredentialRecoveryInLaboratory(
            recoveryClient, expected, evidence,
          );

          const deadline = Date.now() + 3000;
          let blocked = false;

          while (Date.now() < deadline) {
            const [row] = await reader.$queryRaw`
              SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity
                WHERE datname = current_database()
                  AND ${holder.pid} = ANY(pg_blocking_pids(pid))
              ) AS blocked`;

            if (row.blocked) {
              blocked = true;
              break;
            }

            await new Promise(resolve => setTimeout(resolve, 20));
          }

          expect(blocked).toBe(true);
        }, { isolationLevel: "Serializable", timeout: 10000 });

        console.info("WB82_ORDINARY_AUTHORITY_CONTENTION_PASS");
      } finally {
        if (recoveryPromise) await recoveryPromise;
        await recoveryClient.$disconnect();
      }

      const execution = await recoveryPromise;

      expect(execution.authorityConferred).toBe(false);
      expect(execution.automaticRetryAllowed).toBe(false);

      const durable = await reconcileOwnerRecoveryInLaboratory(reader, expected);
      expect(durable.status).toBe("COMMITTED_DEADLINE_UNCONFIRMED");
      expect(durable.authorityConferred).toBe(false);

      const [state] = await reader.$queryRaw`
        SELECT
          (SELECT count(*)::int FROM public."FounderWebAuthnCredential"
           WHERE id = ${credentialId}
             AND "revokedAt" IS NOT NULL) AS historical,
          (SELECT count(*)::int FROM public."FounderWebAuthnCredential"
           WHERE id = ${replacement.id}
             AND "revokedAt" IS NULL) AS replacement,
          (SELECT count(*)::int FROM public."AdministratorCredentialAnchor"
           WHERE "credentialId" = ${credentialId}
             AND "revokedAt" IS NOT NULL) AS revoked_anchor,
          (SELECT count(*)::int FROM public."AdministratorCredentialAnchor"
           WHERE "credentialId" = ${replacement.id}
             AND "revokedAt" IS NULL) AS replacement_anchor,
          (SELECT count(*)::int FROM public."OwnerRecoveryMutationEvidence"
           WHERE "authorizationId" = ${expected.authorizationId}) AS evidence,
          (SELECT count(*)::int FROM public."TenantPermissionGrant"
           WHERE state = 'ACTIVE') AS grants`;

      expect(state).toEqual({
        historical: 1, replacement: 1,
        revoked_anchor: 1, replacement_anchor: 1,
        evidence: 4, grants: 1,
      });

      const replay = await executeCredentialRecoveryInLaboratory(
        root, expected, evidence,
      );

      expect(replay.status).toBe("REJECTED");

      await expect(
        root.$transaction(
          tx => lockAccessProof(tx, oldProof, oldAccess),
          { isolationLevel: "Serializable" },
        ),
      ).rejects.toThrow(/Current execution authority unavailable/);

      console.info("WB82_HISTORICAL_PROOF_DENIED");

      const pendingRequest = {
        ...verifiedPending.assertion,
        proofId: randomBytes(32).toString("hex"),
        secretDigest: hash(randomBytes(32)).toString("hex"),
        verifiedAt: verifiedPending.verifiedAt,
        freshUntil: verifiedPending.freshAuthorityExpiresAt,
      };

      await expect(
        persistAccessProof(pendingRequest),
      ).rejects.toThrow(/Current administrator prerequisites unavailable/);

      console.info("WB82_HISTORICAL_CHALLENGE_DENIED");

      const freshAccess = await accessChallenge(replacement, "replacement");

      await expect(
        verifyProtectedAdministratorAssertion(
          freshAccess.context,
          freshAccess.current,
          freshAccess.response,
          async () => null,
        ),
      ).rejects.toThrow("FRESH_ADMINISTRATOR_AUTHORITY_REJECTED");

      const freshProof = await accessProof(freshAccess);

      expect(freshProof.status).toBe("PROOF_PERSISTED");
      expect(freshAccess.freshCalls()).toBeGreaterThan(0);

      const [freshReceipt] = await root.$transaction(
        tx => lockAccessProof(tx, freshProof, freshAccess),
        { isolationLevel: "Serializable" },
      );

      expect(freshReceipt.canonical).toBe(
        freshAccess.context.retained.operationCanonical,
      );

      console.info("WB82_FRESH_REPLACEMENT_AUTHORITY_PASS");

      console.info("WB76_CREDENTIAL_DURABLE_RECONCILIATION_PASS");
    } finally {
      await reader.$disconnect();
    }
  });
});
