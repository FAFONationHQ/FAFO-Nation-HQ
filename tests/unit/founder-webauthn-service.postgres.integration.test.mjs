import { test, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  session: "sess_test",
  valid: true,
}));

vi.mock("../../lib/foundation/founder-registration-production.ts", () => ({
  createProductionFounderFirstFactorAuthority: () => ({
    async verify() {
      if (!mocks.valid) return { status: "DENIED" };
      return {
        status: "FIRST_FACTOR_VERIFIED",
        provider: "test-provider",
        providerSubject: "user_test",
        tenantId: "test-tenant",
        sessionId: mocks.session,
        firstFactorVerifiedAt: new Date(Date.now()-60000).toISOString(),
        freshUntil: new Date(Date.now()+60000).toISOString(),
        verificationReference: "synthetic-verification",
      };
    },
  }),
}));

vi.mock("../../lib/foundation/founder-webauthn.ts", async load => ({
  ...(await load()),
  verifyFounderEnrollment: async () => ({
    id: "dGVzdC1jcmVkZW50aWFs",
    publicKey: new Uint8Array([1,2,3]),
    counter: 0,
  }),
  verifyFounderAuthentication: async () => 1,
}));

import {
  createFounderWebAuthnService,
  createFounderWebAuthnObservationAuthority,
} from "../../lib/foundation/founder-webauthn-service.ts";

import {
  createPrivilegedSessionVerificationAuthority,
} from "../../lib/foundation/privileged-session-verification.ts";

import {
  validateVerifiedSessionEvidence,
} from "../../lib/foundation/verified-session-evidence.ts";

test("persistent founder security lifecycle", async () => {
  const url = process.env.NRDC_WEBAUTHN_TEST_URL;
  expect(url).toMatch(
    /^postgresql:\/\/[^@]+@127\.0\.0\.1:55445\/nrdc_webauthn_[a-f0-9]{32}\?/
  );

  const db = new PrismaClient({ datasourceUrl: url });

  const runtimeUrl = process.env.NRDC_WEBAUTHN_RUNTIME_TEST_URL;

  if (runtimeUrl) {
    expect(runtimeUrl).toMatch(
      /^postgresql:\/\/nrdc_wa_[a-f0-9]{32}@127\.0\.0\.1:55445\/nrdc_webauthn_[a-f0-9]{32}\?/
    );

    expect(new URL(runtimeUrl).pathname)
      .toBe(new URL(url).pathname);
  }

  const runtimeDb = runtimeUrl
    ? new PrismaClient({ datasourceUrl: runtimeUrl })
    : db;
  const code = "a".repeat(64);
  const digest = createHash("sha256").update(code).digest("hex");
  const service = createFounderWebAuthnService(runtimeDb, {}, digest);
  const token = "synthetic-token";

  const observation = createFounderWebAuthnObservationAuthority(
    runtimeDb, {}, {
      authorityId: "founder-device-integration",
      authorityVersion: 1,
    },
  );

  const verifier = createPrivilegedSessionVerificationAuthority(
    observation, {
      maximumFirstFactorAgeMs: 300000,
      maximumSecondFactorAgeMs: 120000,
    },
  );

  const verifyPrivileged = () => validateVerifiedSessionEvidence(
    token, new Date().toISOString(), verifier,
  );
  const id = "dGVzdC1jcmVkZW50aWFs";

  try {
    const [identity] = await db.$queryRaw`
      SELECT current_database() AS db, inet_server_port() AS port
    `;
    expect(identity.db).toMatch(/^nrdc_webauthn_/);
    expect(Number(identity.port)).toBe(55445);

    if (runtimeUrl) {
      const [runtime] = await runtimeDb.$queryRaw`
        SELECT current_user AS role,
               current_database() AS db,
               inet_server_port() AS port
      `;

      expect(runtime.role).toMatch(/^nrdc_wa_[a-f0-9]{32}$/);
      expect(runtime.db).toBe(identity.db);
      expect(Number(runtime.port)).toBe(55445);

      console.log("RESTRICTED RUNTIME CONNECTION: PASS");
    }

    expect((await verifyPrivileged()).status).toBe("DENIED");

    expect((await service.begin(token,"ENROLL","wrong")).status).toBe("DENIED");
    expect((await service.begin(token,"AUTHENTICATE")).status).toBe("DENIED");

    mocks.valid = false;
    expect((await service.begin(token,"ENROLL",code)).status).toBe("DENIED");
    mocks.valid = true;

    expect((await service.begin(token,"ENROLL",code)).status).toBe("CHALLENGE_READY");

    mocks.session = "sess_other";
    expect((await service.finish(token,"ENROLL",{},code)).status).toBe("DENIED");
    mocks.session = "sess_test";

    expect((await service.finish(token,"ENROLL",{},code)).status).toBe("ENROLLED");
    expect((await verifyPrivileged()).status).toBe("DENIED");
    expect((await service.finish(token,"ENROLL",{},code)).status).toBe("DENIED");
    expect((await service.begin(token,"ENROLL",code)).status).toBe("DENIED");

    expect((await service.begin(token,"AUTHENTICATE")).status).toBe("CHALLENGE_READY");

    const results = await Promise.all([
      service.finish(token,"AUTHENTICATE",{id}),
      service.finish(token,"AUTHENTICATE",{id}),
    ]);

    expect(results.filter(r => r.status === "SECOND_FACTOR_VERIFIED")).toHaveLength(1);

    const proof = await db.founderWebAuthnChallenge.findUnique({
      where: {identityId_purpose:{
        identityId:"test-identity",purpose:"AUTHENTICATE"
      }},
    });

    expect(proof.verifiedAt).not.toBeNull();
    expect(proof.verifiedCredentialId).toBe(id);
    expect(proof.verificationReference).toMatch(/^[a-f0-9]{64}$/);
    expect(proof.sessionId).toBe("sess_test");

    const privileged = await verifyPrivileged();

    expect(privileged.status).toBe("EVIDENCE_VALID");
    expect(privileged.evidence.sessionId).toBe("sess_test");
    expect(privileged.evidence.providerSubject).toBe("user_test");

    expect(Date.parse(privileged.evidence.freshUntil))
      .toBeLessThanOrEqual(proof.expiresAt.getTime());

    mocks.session = "sess_other";
    expect((await verifyPrivileged()).status).toBe("DENIED");
    mocks.session = "sess_test";

    mocks.valid = false;
    expect((await verifyPrivileged()).status).toBe("DENIED");
    mocks.valid = true;

    expect((await verifyPrivileged()).status).toBe("EVIDENCE_VALID");

    console.log("PERSISTENT PRIVILEGED EVIDENCE: PASS");
    console.log("CROSS-SESSION AND INVALID FIRST FACTOR: DENIED");

    expect((await service.finish(token,"AUTHENTICATE",{id})).status).toBe("DENIED");
    expect((await service.begin(token,"AUTHENTICATE")).status).toBe("CHALLENGE_READY");

    expect((await verifyPrivileged()).status).toBe("DENIED");

    await db.founderWebAuthnChallenge.update({
      where: {identityId_purpose:{
        identityId:"test-identity",purpose:"AUTHENTICATE"
      }},
      data: {
        createdAt:new Date(Date.now()-120000),
        expiresAt:new Date(Date.now()-1000),
      },
    });

    expect((await service.finish(token,"AUTHENTICATE",{id})).status).toBe("DENIED");

    expect((await verifyPrivileged()).status).toBe("DENIED");

    // Establish fresh synthetic proof before testing revocation.
    expect((await service.begin(token,"AUTHENTICATE")).status)
      .toBe("CHALLENGE_READY");

    expect((await service.finish(token,"AUTHENTICATE",{id})).status)
      .toBe("SECOND_FACTOR_VERIFIED");

    expect((await verifyPrivileged()).status)
      .toBe("EVIDENCE_VALID");

    await db.founderWebAuthnCredential.update({
      where:{id},data:{revokedAt:new Date()},
    });

    expect((await verifyPrivileged()).status).toBe("DENIED");

    console.log("SUPERSEDED, EXPIRED AND REVOKED PROOF: DENIED");

    expect((await service.begin(token,"AUTHENTICATE")).status).toBe("DENIED");
    expect(await db.founderWebAuthnCredential.count()).toBe(1);

    if (runtimeUrl) {
      await expect(runtimeDb.$executeRaw`
        DELETE FROM public."FounderWebAuthnCredential"
        WHERE "id" = ${id}
      `).rejects.toThrow();

      await expect(runtimeDb.$executeRaw`
        UPDATE public."FounderWebAuthnCredential"
        SET "revokedAt" = NULL
        WHERE "id" = ${id}
      `).rejects.toThrow();

      await expect(runtimeDb.$queryRaw`
        SELECT * FROM public."CommunityMembershipCounter"
      `).rejects.toThrow();

      await expect(runtimeDb.$executeRaw`
        UPDATE public."User"
        SET "role" = "role"
        WHERE "id" = 'test-member'
      `).rejects.toThrow();

      console.log("RESTRICTED MUTATION BOUNDARIES: PASS");
    }
  } finally {
    if (runtimeDb !== db) await runtimeDb.$disconnect();
    await db.$disconnect();
  }
});
