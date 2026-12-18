import { describe as d17Describe, it as d17It, expect as d17Expect,
  vi, beforeEach, afterEach } from "vitest";

import {
  generateKeyPairSync as d17GenerateKeyPair,
  randomBytes as d17RandomBytes,
  createHash as d17CreateHash,
  sign as d17Sign,
} from "node:crypto";

import {
  deriveAdministratorContextSnapshot as d17Snapshot,
  restoreAdministratorContextSnapshot,
} from "../../lib/foundation/administrator-context-binding.ts";

import {
  deriveAdministratorOperationChallenge as d17Challenge,
} from "../../lib/foundation/administrator-operation-challenge.ts";

import {
  verifyProtectedAdministratorAssertion as d17Verify,
} from "../../lib/foundation/administrator-operation-webauthn.ts";

import {
  deriveAdministratorChallengeLifetime,
} from "../../lib/foundation/administrator-challenge-lifetime.ts";

import {
  restrictedAdministratorExecutionPolicy,
} from "../../lib/foundation/restricted-administrator-policy.ts";

import {
  createPrivateAdministratorRuntime,
  createTrustedProtectedAdministratorIssuerService,
} from "../../lib/foundation/privileged-administrator-composition.ts";
import { InternalAdministratorPermissionTransactionOwner } from
  "../../lib/foundation/administrator-permission-transaction-owner.ts";

import {
  resolveAdministratorExecutionEvidence,
} from "../../lib/foundation/administrator-execution-evidence.ts";

const mock = vi.hoisted(() => ({
  terminal: { isTTY: true, fd: 2 },
  write: vi.fn(),
  query: vi.fn(),
  transaction: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("node:process", async original => ({
  ...await original(), stderr: mock.terminal,
}));
vi.mock("node:fs", async original => ({
  ...await original(), writeSync: mock.write,
}));

vi.mock("@prisma/client", async (importOriginal) => {
  const original = await importOriginal();

  return {
    ...original,
    PrismaClient: function () {
      return {
        $queryRaw: mock.query,
        $transaction: mock.transaction,
        $disconnect: mock.disconnect,
      };
    },
  };
});

vi.mock(
  "../../lib/foundation/administrator-execution-evidence.ts",
  () => ({
    resolveAdministratorExecutionEvidence: vi.fn(),
  }),
);

d17Describe("protected cryptographic composition", () => {
  const hash = (value) =>
    d17CreateHash("sha256").update(value).digest("hex");

const operation = Object.freeze({
  tenantId: "fafo-nation",
  memberId: "lab-target",
  membershipId: "lab-target-membership",
  permission: "catalog.operate",
  grantId: "lab-target-grant",
  operationId: "lab-operation",
  action: "ISSUE",
  expectedVersion: null,
});

const observed = "2026-12-14T12:00:00.000Z";
const earlier = "2026-12-14T11:59:55.000Z";
const freshUntil = "2026-12-14T12:00:25.000Z";

function administratorFixture() {
  return {
    tenantId: "fafo-nation",
    identityId: "lab-identity",
    memberId: "lab-member",
    membershipId: "lab-membership",
    permission: "permission.manage",
    evaluatedAt: observed,
    session: {
      status: "VERIFIED",
      actorKind: "HUMAN",
      provider: "clerk",
      providerSubject: "user_eng02_lab",
      sessionId: "lab-session",
      authorityId: "lab-session-authority",
      authorityVersion: 1,
      verificationReference: "lab-verification",
      authenticatedAt: observed,
      verifiedAt: observed,
      freshUntil,
      binding: {
        credentialFingerprint: hash("synthetic-session-evidence"),
        evaluatedAt: observed,
      },
    },
    grant: {
      status: "GRANTED",
      authorityId: "lab-permission-authority",
      authorityVersion: 1,
      grantId: "lab-administrator-grant",
      grantVersion: 0,
      effectiveAt: earlier,
      freshUntil,
      binding: {
        tenantId: "fafo-nation",
        memberId: "lab-member",
        membershipId: "lab-membership",
        permission: "permission.manage",
        evaluatedAt: observed,
      },
    },
  };
}



  function cryptoFixture(ageMilliseconds = 0) {
    const now = Date.now() - ageMilliseconds;

    const evaluatedAt = new Date(now - 1000).toISOString();
    const effectiveAt = new Date(now - 6000).toISOString();
    const issuedAt = new Date(now - 500).toISOString();
    const expiresAt = new Date(now + 20000).toISOString();

    const admin = administratorFixture();

    admin.evaluatedAt = evaluatedAt;
    admin.session.authenticatedAt = evaluatedAt;
    admin.session.verifiedAt = evaluatedAt;
    admin.session.binding.evaluatedAt = evaluatedAt;
    admin.session.freshUntil = expiresAt;

    admin.grant.effectiveAt = effectiveAt;
    admin.grant.binding.evaluatedAt = evaluatedAt;
    admin.grant.freshUntil = expiresAt;

    // Temporary software-generated P-256 key pair.
    // No physical authenticator or production credential is used.
    const keys = d17GenerateKeyPair("ec", {
      namedCurve: "prime256v1",
    });

    const jwk = keys.publicKey.export({ format: "jwk" });

    // COSE EC2 public key:
    // kty=EC2, alg=ES256, crv=P-256, x, y.
    const publicKey = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y, "base64url"),
    ]);

    const credentialId = d17RandomBytes(32).toString("base64url");

    const scope = {
      tenantId: admin.tenantId,
      identityId: admin.identityId,
      memberId: admin.memberId,
      membershipId: admin.membershipId,
    };

    const anchor = {
      ...scope,
      credentialId,
      publicKeySha256: hash(publicKey),
      version: 0,
      revokedAt: null,
    };

    const credential = {
      ...scope,
      id: credentialId,
      publicKey: new Uint8Array(publicKey),
      revokedAt: null,
    };

    const retained = d17Snapshot(operation, admin);

    const binding = d17Challenge(
      operation,
      admin,
      anchor,
      credential,
      d17RandomBytes(32).toString("hex"),
    );

    const protectedContext = {
      retained,
      binding,
      lifetime: { issuedAt, expiresAt },
      consumedAt: null,
      trustedCounter: 4,
    };

    const current = {
      anchor,
      credential,
      trustedCounter: 4,
    };

    function signedAssertion(challenge = binding.challenge) {
      const clientData = Buffer.from(JSON.stringify({
        type: "webauthn.get",
        challenge,
        origin: "https://www.fafonationhq.com",
        crossOrigin: false,
      }), "utf8");

      const authenticatorData = Buffer.alloc(37);

      d17CreateHash("sha256")
        .update("www.fafonationhq.com")
        .digest()
        .copy(authenticatorData, 0);

      // User presence and user verification.
      authenticatorData[32] = 0x05;

      authenticatorData.writeUInt32BE(5, 33);

      const signedBytes = Buffer.concat([
        authenticatorData,
        d17CreateHash("sha256").update(clientData).digest(),
      ]);

      const signature = d17Sign(
        "sha256",
        signedBytes,
        keys.privateKey,
      );

      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString("base64url"),
          authenticatorData: authenticatorData.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    }

    let freshCalls = 0;

    async function freshEvidence() {
      freshCalls += 1;

      const fresh = structuredClone(admin);
      const currentTime = new Date().toISOString();

      fresh.evaluatedAt = currentTime;
      fresh.session.verifiedAt = currentTime;
      fresh.session.binding.evaluatedAt = currentTime;
      fresh.grant.binding.evaluatedAt = currentTime;

      fresh.session.binding.credentialFingerprint =
        hash("new-synthetic-evidence");

      fresh.session.verificationReference =
        "fresh-verification";

      return fresh;
    }

    function execute(
      response = signedAssertion(),
      resolver = freshEvidence,
    ) {
      return d17Verify(
        protectedContext,
        current,
        response,
        resolver,
      );
    }

    return {
      admin,
      protectedContext,
      current,
      signedAssertion,
      freshEvidence,
      execute,
      freshCalls: () => freshCalls,
    };
  }



  // Database receipts and provider evidence are synthetic in
  // these application tests. ES256 verification remains real.

  let candidate;
  let stored;
  let counter;
  let reads;
  let persists;
  let drift;
  let deny;
  let authorityCalls;
  let denyAt;

  const configuration = {
    mode: "ISOLATED_LAB",
    databaseUrl:
      "postgresql://nrdc_d23_issuer:synthetic@127.0.0.1:60033/nrdc_d37_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?schema=public",
    databaseOid: "12345",
  };

  const dependencies = {
    identities: {},
    members: {},
    tenants: {},
    memberships: {},
    permissions: {},
    freshnessPolicy: restrictedAdministratorExecutionPolicy,
  };

  const authenticationPolicy = {
    maximumFirstFactorAgeMs: 300000,
    maximumSecondFactorAgeMs: 120000,
  };

  const authentication = "synthetic-provider-credential";

  const create = () =>
    createTrustedProtectedAdministratorIssuerService(
      configuration,dependencies,{},authenticationPolicy,
    );

  const begin = (service) =>
    service.begin(
      operation,
      authentication,
      candidate.current.anchor.credentialId,
    );

  beforeEach(() => {
    vi.resetAllMocks();

    for (const key of Object.keys(process.env)) {
      if (/^(DEBUG|RUST_LOG|RUST_BACKTRACE|PRISMA_LOG.*|PRISMA_DEBUG.*|OTEL_.*|SENTRY_.*)$/i.test(key)) {
        vi.stubEnv(key,undefined);
      }
    }

    candidate = cryptoFixture();
    stored = null;
    counter = 4;
    reads = 0;
    persists = 0;
    drift = false;
    deny = false;
    authorityCalls = 0;
    denyAt = Infinity;

    resolveAdministratorExecutionEvidence.mockImplementation(
      async (supplied, credential) => {
        authorityCalls++;

        if (
          deny
          || authorityCalls >= denyAt
          || credential !== authentication
        ) return { status: "DENIED" };

        return {
          status: "ADMINISTRATOR_EVIDENCE_CANDIDATE",
          operation: supplied,
          administrator: await candidate.freshEvidence(),
        };
      },
    );

    mock.disconnect.mockResolvedValue(undefined);

    mock.transaction.mockImplementation(
      async (work) => work({ $queryRaw: mock.query }),
    );

    mock.query.mockImplementation(async (parts,...values) => {
      const sql = parts.join(" ");

      if (sql.includes("AS admitted")) {
        return [{ admitted: true }];
      }

      if (sql.includes("has_function_privilege")) {
        return [{
          role: "nrdc_d23_issuer",
          session: "nrdc_d23_issuer",
          database: "nrdc_d37_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          oid: "12345",
          host: "127.0.0.1",
          port: 60033,
          restricted: true,
          protected_rpc: true,
          no_direct_authority: true,
          settings_ok: !drift,
        }];
      }

      if (sql.includes("synchronous_commit")) {
        return [];
      }

      if (sql.includes(
        "SELECT public.read_protected_administrator_credential("
      )) {
        reads++;

        const { anchor,credential } = candidate.current;

        if (values[3] !== anchor.credentialId) {
          return [{ receipt: null }];
        }

        const { publicKey,...scope } = credential;

        return [{
          receipt: {
            anchor,
            credential: {
              ...scope,
              publicKeyHex: Buffer.from(publicKey).toString("hex"),
            },
            trustedCounter: counter,
          },
        }];
      }

      if (sql.includes(
        "SELECT public.create_protected_administrator_challenge("
      )) {
        const request = JSON.parse(values[0]);

        const retained = {
          operationCanonical: request.operationCanonical,
          operationFingerprint: request.operationFingerprint,
          contextCanonical: request.contextCanonical,
          contextFingerprint: request.contextFingerprint,
        };

        const original = restoreAdministratorContextSnapshot(retained);

        const lifetime = deriveAdministratorChallengeLifetime(
          original.administrator,
          new Date().toISOString(),
        );

        stored = {
          retained,
          binding: {
            challenge: request.challenge,
            nonce: request.nonce,
            operationFingerprint: request.operationFingerprint,
            contextFingerprint: request.contextFingerprint,
            credentialId: request.credentialId,
            credentialAnchorVersion: request.credentialAnchorVersion,
            policyVersion: request.policyVersion,
          },
          lifetime,
          consumedAt: null,
          trustedCounter: request.trustedCounter,
        };

        return [{
          receipt: {
            challenge: request.challenge,
            ...lifetime,
          },
        }];
      }

      if (sql.includes(
        "SELECT public.read_protected_administrator_challenge("
      )) {
        return [{
          receipt:
            stored
            && !stored.consumedAt
            && values[0] === stored.binding.challenge
            && values[4] === candidate.admin.session.sessionId
              ? structuredClone(stored)
              : null,
        }];
      }

      if (sql.includes(
        "FROM public.persist_administrator_operation_proof("
      )) {
        persists++;

        const issuedAt = new Date();

        counter = Number(values[4]);
        stored.consumedAt = issuedAt.toISOString();

        return [{
          proofId: values[5],
          issuedAt,
          expiresAt: new Date(Math.min(
            Date.parse(stored.lifetime.expiresAt),
            values[8].getTime(),
          )),
        }];
      }

      throw new Error("UNEXPECTED_SYNTHETIC_QUERY");
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mock.terminal.isTTY = true;
    vi.unstubAllEnvs();
  });

  d17Describe("private owner confirmation", () => {
    async function session() {
      const url = role => configuration.databaseUrl.replace("nrdc_d23_issuer", role);
      const admitted = role => [{
        role, session: role, database: new URL(url(role)).pathname.slice(1),
        oid: "12345", host: "127.0.0.1", port: 60033, restricted: true,
        read_only: true, no_schema_create: true, no_protected_access: true,
        no_protected_rpc: true, no_authority_mutation: true, row_policies_enabled: true,
        protected_rpc: true, no_direct_authority: true, settings_ok: true,
      }];
      mock.query
        .mockResolvedValueOnce(admitted("nrdc_d48_authority_reader"))
        .mockResolvedValueOnce(admitted("nrdc_d23_issuer"))
        .mockResolvedValueOnce(admitted("nrdc_d23_administrator"));
      mock.write.mockImplementation((_fd, bytes) => bytes.length);
      const execute = vi.spyOn(InternalAdministratorPermissionTransactionOwner.prototype,
        "executeObserved").mockResolvedValue({ status: "COMMITTED" });
      const runtime = await createPrivateAdministratorRuntime({
        mode: "ISOLATED_LAB", databaseOid: configuration.databaseOid,
        readerDatabaseUrl: url("nrdc_d48_authority_reader"),
        issuerDatabaseUrl: configuration.databaseUrl,
        administratorDatabaseUrl: url("nrdc_d23_administrator"),
      }, {});
      const { options } = await begin(runtime);
      const assertion = candidate.signedAssertion(options.challenge);
      const confirm = (request = operation) => runtime.confirm(
        request, authentication, options.challenge, assertion,
      );
      return { runtime, execute, confirm };
    }

    const output = () => mock.write.mock.calls.map(([, bytes]) => bytes.toString()).join("");

    d17It.each([
      "COMMITTED", "COMMITTED_DEADLINE_UNCONFIRMED", "TRANSACTION_UNCONFIRMED",
      "DENIED", "INVALID", "STALE", "UNAVAILABLE", "UNKNOWN", "THROWN",
    ])("reports %s and consumes the runtime once", async status => {
      const { runtime, execute, confirm } = await session();
      if (status === "THROWN") execute.mockRejectedValue(new Error(authentication));
      else execute.mockResolvedValue({ status });
      const pending = confirm();
      d17Expect((await confirm()).status).toBe("UNAVAILABLE");
      const expected = ["UNKNOWN", "THROWN"].includes(status)
        ? "TRANSACTION_UNCONFIRMED" : status;
      const uncertain = expected.endsWith("UNCONFIRMED");
      d17Expect(await pending).toEqual({ status: expected, ownerActionRequired: uncertain });
      d17Expect(await begin(runtime)).toBeNull();
      d17Expect((await confirm()).status).toBe("UNAVAILABLE");
      d17Expect(persists).toBe(1);
      d17Expect(execute).toHaveBeenCalledTimes(1);
      const [request, credential, proof] = execute.mock.calls[0];
      d17Expect(request).toEqual(operation);
      d17Expect(credential).toBe(authentication);
      d17Expect(mock.write.mock.invocationCallOrder[2]).toBeLessThan(execute.mock.invocationCallOrder[0]);
      for (const id of [operation.operationId, operation.grantId, proof.proofId, expected + "."]) {
        d17Expect(output()).toContain(id);
      }
      if (uncertain) d17Expect(output()).toContain("DO NOT RETRY");
      d17Expect(output()).not.toContain(proof.secret);
      d17Expect(output()).not.toContain(authentication);
      d17Expect(await runtime.close()).toBe(true);
    });

    d17It("blocks proof issuance without a terminal", async () => {
      const { runtime, execute, confirm } = await session();
      mock.terminal.isTTY = false;
      await d17Expect(confirm()).rejects.toThrow("OWNER_INTERACTIVE_TERMINAL_REQUIRED");
      d17Expect(persists).toBe(0);
      d17Expect(execute).not.toHaveBeenCalled();
      await runtime.close();
    });

    d17It("rejects a substituted operation before proof persistence", async () => {
      const { runtime, execute, confirm } = await session();
      d17Expect((await confirm({ ...operation, operationId: "different" })).status).toBe("UNAVAILABLE");
      d17Expect(persists).toBe(0);
      d17Expect(execute).not.toHaveBeenCalled();
      await runtime.close();
    });

    d17It("cannot resume after losing the terminal during execution", async () => {
      const { runtime, execute, confirm } = await session();
      execute.mockImplementation(async () => {
        mock.terminal.isTTY = false;
        return { status: "COMMITTED" };
      });
      await d17Expect(confirm()).rejects.toThrow("OWNER_INTERACTIVE_TERMINAL_REQUIRED");
      d17Expect(output()).toContain("If interrupted, reconcile");
      d17Expect(output()).not.toContain("COMMITTED");
      d17Expect((await confirm()).status).toBe("UNAVAILABLE");
      d17Expect(execute).toHaveBeenCalledTimes(1);
      await runtime.close();
    });
  });

  d17It("trusted facade exposes only begin issue and close", async () => {
    const service = await create();

    d17Expect(service).not.toBeNull();
    d17Expect(Object.keys(service).sort()).toEqual([
      "begin","close","issue",
    ]);

    await service.close();

    d17Expect(await begin(service)).toBeNull();
    d17Expect(reads).toBe(0);
  });

  d17It("trusted facade rejects authority denial and unsafe connection", async () => {
    const service = await create();

    deny = true;

    d17Expect(await begin(service)).toBeNull();
    d17Expect(reads).toBe(0);

    deny = false;
    drift = true;

    d17Expect(await begin(service)).toBeNull();
    d17Expect(reads).toBe(0);
    d17Expect(stored).toBeNull();

    await service.close();
  });

  d17It("trusted facade commits a server-owned challenge without releasing authority", async () => {
    const service = await create();
    const result = await begin(service);

    d17Expect(result).not.toBeNull();
    d17Expect(Object.keys(result).sort()).toEqual([
      "expiresAt","options",
    ]);

    d17Expect(result.options.challenge)
      .toBe(stored.binding.challenge);

    d17Expect(result.options.challenge)
      .not.toBe(candidate.protectedContext.binding.challenge);

    d17Expect(result.options.userVerification).toBe("required");
    d17Expect(result.options.timeout).toBeLessThanOrEqual(30000);
    d17Expect(reads).toBe(1);
    d17Expect(persists).toBe(0);

    await service.close();
  });

  d17It("trusted facade rejects substituted operation and post-assertion authority denial", async () => {
    const service = await create();
    const begun = await begin(service);
    const challenge = begun.options.challenge;

    d17Expect(await service.issue(
      { ...operation,operationId: "substituted-operation" },
      authentication,
      challenge,
      candidate.signedAssertion(challenge),
    )).toBeNull();

    // Allow initial authority resolution, then deny the
    // independently invoked post-signature observation.

    denyAt = authorityCalls + 2;

    d17Expect(await service.issue(
      operation,
      authentication,
      challenge,
      candidate.signedAssertion(challenge),
    )).toBeNull();

    d17Expect(authorityCalls).toBe(denyAt);
    d17Expect(persists).toBe(0);
    d17Expect(stored.consumedAt).toBeNull();

    await service.close();
  });

  d17It("trusted facade verifies real signature and rereads credential before one persistence", async () => {
    const service = await create();
    const begun = await begin(service);
    const challenge = begun.options.challenge;

    const proof = await service.issue(
      operation,
      authentication,
      challenge,
      candidate.signedAssertion(challenge),
    );

    d17Expect(proof).not.toBeNull();
    d17Expect(proof.status).toBe("PROOF_PERSISTED");
    d17Expect(authorityCalls).toBe(3);
    d17Expect(reads).toBe(3);
    d17Expect(persists).toBe(1);
    d17Expect(counter).toBe(5);

    d17Expect(await service.issue(
      operation,
      authentication,
      challenge,
      candidate.signedAssertion(challenge),
    )).toBeNull();

    d17Expect(persists).toBe(1);

    await service.close();
  });
});
