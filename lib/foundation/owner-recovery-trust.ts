import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { createProductionFounderFirstFactorAuthority } from "./founder-registration-production";
import { founderAuthenticationOptions, verifyFounderAuthentication } from "./founder-webauthn";
import {
  canonicalOwnerRecoveryAuthorization, ownerRecoveryKeyFingerprint,
  verifyOwnerRecoverySignature, type OwnerRecoveryAuthorization,
} from "./owner-recovery-authorization";

type Tx = Prisma.TransactionClient;
type FactorAuthority = ReturnType<typeof createProductionFounderFirstFactorAuthority>;
type Assertion = Parameters<typeof verifyFounderAuthentication>[0];
type Scope = Pick<OwnerRecoveryAuthorization, "tenantId" | "identityId" | "memberId" | "membershipId">;
type Anchor = Scope & {
  credentialId: string; publicKey: Uint8Array; publicKeySha256: string; trustedCounter: bigint;
};
type Evidence = { canonical: string; assertion: Assertion; possession: string };
type Trust = Anchor & {
  publicKeyDer: Uint8Array; registrationReference: string; registrationEvidence: Evidence;
  previousCounter: bigint; verifiedCounter: bigint; registeredAt: Date;
};

const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const domain = "nrdc-owner-recovery-registration-v1";
function requireTrust(ok: unknown): asserts ok {
  if (!ok) throw new Error("RECOVERY_TRUST_DENIED");
}

// Private composition only. No caller-selected role, production admission or default client.
async function labClock(tx: Tx) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT clock_timestamp() AS now FROM pg_roles
    WHERE rolname=current_user AND current_user=session_user
      AND current_user='a4_lab_verifier' AND NOT rolsuper AND NOT rolbypassrls
      AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolinherit
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid)
      AND current_database() ~ '^a4_[a-f0-9]{12}$'
      AND inet_server_addr()='127.0.0.1' AND inet_server_port()=61349`;
  requireTrust(row);
  return row.now.getTime();
}

async function founder(db: PrismaClient, authority: FactorAuthority, token: string, id: string) {
  const factor = await authority.verify(token);
  const now = await labClock(db);
  requireTrust(factor.status === "FIRST_FACTOR_VERIFIED" && factor.tenantId === "fafo-nation");
  const age = now - Date.parse(factor.firstFactorVerifiedAt);
  requireTrust(age >= 0 && age < 300000 && now < Date.parse(factor.freshUntil));
  const rows = await db.$queryRaw<Anchor[]>`
    SELECT a."tenantId", a."identityId", a."memberId", a."membershipId",
           a."credentialId", a."publicKeySha256", a."trustedCounter", c."publicKey"
    FROM public."AdministratorCredentialAnchor" a
    JOIN public."FounderWebAuthnCredential" c ON c.id=a."credentialId"
      AND c."identityId"=a."identityId" AND c."tenantId"=a."tenantId"
      AND c."memberId"=a."memberId" AND c."membershipId"=a."membershipId"
    JOIN public."AuthenticationIdentity" i ON i.id=a."identityId" AND i."memberId"=a."memberId"
    WHERE i.provider=${factor.provider} AND i."providerSubject"=${factor.providerSubject}
      AND a."tenantId"=${factor.tenantId} AND a."credentialId"=${id}
      AND a."revokedAt" IS NULL AND c."revokedAt" IS NULL AND i.status='ACTIVE'`;
  const anchor = rows[0];
  requireTrust(rows.length === 1 && digest(anchor.publicKey) === anchor.publicKeySha256);
  return { anchor, now, session: digest(factor.sessionId),
    deadline: Math.min(Date.parse(factor.freshUntil), Date.parse(factor.firstFactorVerifiedAt) + 300000) };
}

function registration(a: Anchor, keyId: string, session: string, nonce: string, start: number) {
  return JSON.stringify([domain, a.tenantId, a.identityId, a.memberId, a.membershipId,
    a.credentialId, a.publicKeySha256, Number(a.trustedCounter), keyId, session, nonce, start]);
}

async function verifyRegistration(a: Anchor, der: Uint8Array, evidence: Evidence) {
  const { canonical, assertion, possession } = evidence;
  const signature = Buffer.from(possession, "base64url");
  requireTrust(signature.length === 64 && signature.toString("base64url") === possession);
  // Reject noncanonical and small-order Ed25519 public encodings before proof of possession.
  const y = Buffer.from(der.slice(12));
  y[31] &= 127;
  const hex = y.toString("hex");
  requireTrust(![
    "00".repeat(32), "01" + "00".repeat(31),
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  ].includes(hex) && y.reverse().toString("hex") < "7f" + "ff".repeat(30) + "ec");
  requireTrust(verify(null, Buffer.from(canonical), createPublicKey({
    key: Buffer.from(der), format: "der", type: "spki",
  }), signature));
  return verifyFounderAuthentication(assertion, Buffer.from(digest(canonical), "hex").toString("base64url"),
    { id: a.credentialId, publicKey: new Uint8Array(a.publicKey), counter: Number(a.trustedCounter) });
}

// Trusted host supplies the independently composed founder verifier. Only public
// key material enters this process. Both signatures cover the same one-use request.
export async function beginOwnerRecoveryRegistration(
  db: PrismaClient, authority: FactorAuthority, token: string, credentialId: string,
  publicKeyDer: Uint8Array,
) {
  const der = Buffer.from(publicKeyDer);
  const keyId = ownerRecoveryKeyFingerprint(der);
  const first = await founder(db, authority, token, credentialId);
  const nonce = randomBytes(32).toString("hex");
  const canonical = registration(first.anchor, keyId, first.session, nonce, first.now);
  const reference = digest(canonical);
  const options = await founderAuthenticationOptions([credentialId]);
  let used = false;
  return Object.freeze({
    canonical, reference,
    options: { ...options, challenge: Buffer.from(reference, "hex").toString("base64url"), timeout: 30000 },
    async confirm(response: Assertion, signature: Uint8Array) {
      requireTrust(!used);
      used = true;
      const evidence = { canonical, assertion: structuredClone(response),
        possession: Buffer.from(signature).toString("base64url") };
      const counter = await verifyRegistration(first.anchor, der, evidence);
      const fresh = await founder(db, authority, token, credentialId);
      const a = fresh.anchor;
      requireTrust(registration(a, keyId, fresh.session, nonce, first.now) === canonical);
      const deadline = Math.min(first.now + 30000, first.deadline, fresh.deadline);
      return db.$transaction(async tx => {
        const now = await labClock(tx);
        requireTrust(now >= first.now && now < deadline);
        const count = await tx.$executeRaw`
          INSERT INTO public."OwnerRecoveryTrust" ("tenantId","identityId","memberId","membershipId",
            "trustKeyId","publicKeyDer","credentialId","previousCounter","verifiedCounter",
            "registrationReference","registrationEvidence")
          VALUES (${a.tenantId},${a.identityId},${a.memberId},${a.membershipId},${keyId},${der},
            ${credentialId},${a.trustedCounter},${counter},${reference},${JSON.stringify(evidence)}::jsonb)`;
        const end = await labClock(tx);
        requireTrust(count === 1 && end >= now && end < deadline);
        return reference;
      }, { isolationLevel: "Serializable", timeout: 5000 });
    },
  });
}

// Internal Unit B transaction seam. The expected request must come from the
// independently governed mutation plan. The deferred DB guard rejects every
// standalone commit, including autocommit. Never report this insert as success.
export async function stageOwnerRecoveryAuthorization(
  tx: Tx, plan: OwnerRecoveryAuthorization, supplied: OwnerRecoveryAuthorization,
  signature: Uint8Array, resultReference: string,
): Promise<void> {
  const expected = structuredClone(plan);
  const authorization = structuredClone(supplied);
  const sig = Buffer.from(signature);
  const canonical = canonicalOwnerRecoveryAuthorization(authorization);
  await labClock(tx);
  const [r] = await tx.$queryRaw<Trust[]>`
    SELECT r.*, c."publicKey", a."publicKeySha256"
    FROM public."OwnerRecoveryTrust" r
    JOIN public."AdministratorCredentialAnchor" a ON a."credentialId"=r."credentialId"
      AND a."tenantId"=r."tenantId" AND a."memberId"=r."memberId"
      AND a."identityId"=r."identityId" AND a."membershipId"=r."membershipId"
    JOIN public."FounderWebAuthnCredential" c ON c.id=a."credentialId"
    WHERE r."tenantId"=${expected.tenantId} AND r."trustKeyId"=${expected.trustKeyId}
      AND r."revokedAt" IS NULL`;
  requireTrust(r && r.identityId === expected.identityId && r.memberId === expected.memberId
    && r.membershipId === expected.membershipId && digest(r.publicKey) === r.publicKeySha256);
  // Do not authorize recovery on a database row or approval reference alone.
  const evidence = r.registrationEvidence;
  const [, , , , , , , , , session, nonce, start] = JSON.parse(evidence.canonical);
  const original = { ...r, trustedCounter: r.previousCounter };
  requireTrust(Number.isSafeInteger(start) && start <= r.registeredAt.getTime()
    && r.registeredAt.getTime() - start < 30000 && digest(evidence.canonical) === r.registrationReference
    && registration(original, expected.trustKeyId, session, nonce, start) === evidence.canonical
    && await verifyRegistration(original, r.publicKeyDer, evidence) === Number(r.verifiedCounter));
  requireTrust(verifyOwnerRecoverySignature({ authorization, expected, signature: sig,
    trustedPublicKeyDer: r.publicKeyDer, observedAt: await labClock(tx) }));
  const a = authorization;
  const count = await tx.$executeRaw`
    INSERT INTO public."OwnerRecoveryExecution" ("tenantId","identityId","memberId","membershipId",
      "trustKeyId","incidentId","authorizationId","operation","targetId","replacementFingerprint",
      "authorizationCanonical","authorizationDigest","authorizationSignature","issuedAt","expiresAt","resultReference")
    VALUES (${a.tenantId},${a.identityId},${a.memberId},${a.membershipId},${a.trustKeyId},${a.incidentId},
      ${a.authorizationId},${a.operation},${a.targetId},${a.replacementFingerprint},${canonical},
      ${digest(canonical)},${sig},${new Date(a.issuedAt)},${new Date(a.expiresAt)},${resultReference})`;
  requireTrust(count === 1);
}
