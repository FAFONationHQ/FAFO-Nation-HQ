import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  applyMappingTransaction,
  MappingTransactionFault,
} from "../../lib/foundation/catalog-mapping-transaction.ts";
import {
  prepareMappingOperation,
} from "../../lib/catalog/prepared-mapping-operation.ts";

async function verifyIdentity(client) {
  const [identity] = await client.$queryRawUnsafe(
    "SELECT current_database() AS db, current_user AS usr, inet_server_port() AS port"
  );

  assert.equal(identity.db, "f09_l10r_regression_20261203");
  assert.equal(identity.usr, "pkg1b_test");
  assert.equal(Number(identity.port), 55445);
}

async function counts(client) {
  return [
    await client.tenant.count(),
    await client.catalogMappingAuthority.count(),
    await client.catalogMappingAuthorityEvent.count(),
  ];
}

function evidence(approvalRequired) {
  return {
    approvalEvidence: approvalRequired
      ? { syntheticFixture: true, reference: "writer-test-approval" }
      : null,
    provenance: {
      evidenceReference: "writer-test-evidence",
      authorityReference: "writer-test-authority",
      recordedAt: new Date().toISOString(),
    },
  };
}

function expectFault(code) {
  return error =>
    error instanceof MappingTransactionFault
    && error.code === code;
}

for (const kind of [
  "EDITOR_PRODUCT_BINDING",
  "STATIC_PRESENTATION",
]) {
  test(`${kind}: live atomic lifecycle and replay acceptance`, async () => {
    const client = new PrismaClient();
    const tenantId = `mapping-writer-${randomUUID()}`;
    const rollback = new Error("Intentional fixture rollback");
    let accepted = false;

    try {
      await verifyIdentity(client);
      const baseline = await counts(client);

      try {
        await client.$transaction(async tx => {
          await verifyIdentity(tx);

          const time = new Date();

          await tx.tenant.create({
            data: {
              id: tenantId,
              status: "ACTIVE",
              provisioningReference: "mapping-writer-test",
              createdAt: time,
              updatedAt: time,
            },
          });

          const base = {
            tenantId,
            kind,
            scope: { syntheticFixture: true, product: "fixture-product" },
            mappingId: "mapping-original",
            subjectId: "synthetic-writer-subject",
            replacementId: null,
            mappingPayload: { syntheticFixture: true },
            dependencyProvenance: [
              { syntheticFixture: true, reference: "fixture-dependency" },
            ],
          };

          function operation(action, operationId, expectedVersion, changes = {}) {
            const approvalRequired = [
              "ESTABLISH", "REACTIVATE", "SUPERSEDE",
            ].includes(action);

            return {
              ...base,
              action,
              operationId,
              expectedVersion,
              ...(approvalRequired ? {} : {
                mappingPayload: null,
                dependencyProvenance: null,
              }),
              ...changes,
            };
          }

          async function apply(input) {
            await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");

            const result = await applyMappingTransaction(
              tx,
              prepareMappingOperation(input),
              evidence([
                "ESTABLISH", "REACTIVATE", "SUPERSEDE",
              ].includes(input.action)),
            );

            await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");

            return result;
          }

          const establish = operation("ESTABLISH", "op-establish", null);
          const first = await apply(establish);

          assert.equal(first.status, "APPLIED");
          assert.equal(first.resultingState, "ACTIVE");
          assert.equal(first.resultingVersion, 0);

          const replay = await apply(establish);
          assert.equal(replay.status, "REPLAYED");
          assert.equal(replay.eventId, first.eventId);

          await assert.rejects(
            () => apply({
              ...establish,
              mappingPayload: { syntheticFixture: true, changed: true },
            }),
            expectFault("REPLAY_CONFLICT"),
          );

          await assert.rejects(
            () => apply(operation("ESTABLISH", "op-duplicate", null, {
              mappingId: "mapping-duplicate",
            })),
            expectFault("INVALID_TRANSITION"),
          );

          const invalidated = await apply(
            operation("INVALIDATE", "op-invalidate", 0),
          );

          assert.equal(invalidated.resultingState, "INVALIDATED");
          assert.equal(invalidated.resultingVersion, 1);

          await assert.rejects(
            () => apply(operation("REACTIVATE", "op-stale", 0)),
            expectFault("STALE_STATE"),
          );

          const reactivated = await apply(
            operation("REACTIVATE", "op-reactivate", 1),
          );

          assert.equal(reactivated.resultingState, "ACTIVE");
          assert.equal(reactivated.resultingVersion, 2);

          const supersede = operation("SUPERSEDE", "op-supersede", 2, {
            replacementId: "mapping-replacement",
          });

          const superseded = await apply(supersede);

          assert.equal(superseded.resultingState, "SUPERSEDED");
          assert.equal(superseded.resultingVersion, 3);
          assert.equal(superseded.replacementId, "mapping-replacement");

          const replacement = await tx.catalogMappingAuthority.findUnique({
            where: {
              tenantId_id: {
                tenantId,
                id: "mapping-replacement",
              },
            },
          });

          assert.equal(replacement.state, "ACTIVE");
          assert.equal(replacement.version, 0);
          assert.equal(replacement.scopeKey, prepareMappingOperation(baseWithAction()).scopeKey);

          function baseWithAction() {
            return establish;
          }

          const replacementEvent =
            await tx.catalogMappingAuthorityEvent.findUnique({
              where: {
                tenantId_mappingId_resultingVersion: {
                  tenantId,
                  mappingId: "mapping-replacement",
                  resultingVersion: 0,
                },
              },
            });

          const parentEvent =
            await tx.catalogMappingAuthorityEvent.findUnique({
              where: {
                tenantId_operationId: {
                  tenantId,
                  operationId: "op-supersede",
                },
              },
            });

          assert.equal(replacementEvent.action, "ESTABLISH");
          assert.equal(
            replacementEvent.transactionMarker,
            parentEvent.transactionMarker,
          );
          assert.equal(
            replacementEvent.requestFingerprint,
            parentEvent.requestFingerprint,
          );
          assert.deepEqual(
            replacementEvent.approvalEvidence,
            parentEvent.approvalEvidence,
          );

          const supersedeReplay = await apply(supersede);
          assert.equal(supersedeReplay.status, "REPLAYED");
          assert.equal(supersedeReplay.eventId, superseded.eventId);

          const withdrawn = await apply(
            operation("WITHDRAW", "op-withdraw", 0, {
              mappingId: "mapping-replacement",
            }),
          );

          assert.equal(withdrawn.resultingState, "WITHDRAWN");
          assert.equal(withdrawn.resultingVersion, 1);

          await assert.rejects(
            () => apply(operation("REACTIVATE", "op-terminal", 1, {
              mappingId: "mapping-replacement",
            })),
            expectFault("INVALID_TRANSITION"),
          );

          const historical = await apply(establish);
          assert.equal(historical.status, "REPLAYED");
          assert.equal(historical.resultingVersion, 0);

          const historicalReplacement = await apply(supersede);
          assert.equal(historicalReplacement.status, "REPLAYED");

          const mappings = await tx.catalogMappingAuthority.findMany({
            where: { tenantId },
            orderBy: { id: "asc" },
          });

          assert.equal(mappings.length, 2);
          assert.equal(mappings[0].state, "SUPERSEDED");
          assert.equal(mappings[1].state, "WITHDRAWN");

          assert.equal(
            await tx.catalogMappingAuthorityEvent.count({
              where: { tenantId },
            }),
            6,
          );

          assert.equal(
            await tx.catalogMappingAuthorityEvent.count({
              where: {
                tenantId,
                operationId: {
                  in: [
                    "op-duplicate",
                    "op-stale",
                    "op-terminal",
                  ],
                },
              },
            }),
            0,
          );

          await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");

          accepted = true;

          console.log(`${kind}: all five lifecycle operations PASS`);
          console.log(`${kind}: replay and conflict containment PASS`);
          console.log(`${kind}: replacement and terminal history PASS`);

          throw rollback;
        }, {
          isolationLevel: "Serializable",
          timeout: 30000,
        });

        assert.fail("Fixture unexpectedly committed");
      } catch (error) {
        if (error !== rollback) throw error;
      }

      assert.equal(accepted, true);

      assert.equal(
        await client.tenant.count({ where: { id: tenantId } }),
        0,
      );

      assert.equal(
        await client.catalogMappingAuthority.count({ where: { tenantId } }),
        0,
      );

      assert.equal(
        await client.catalogMappingAuthorityEvent.count({ where: { tenantId } }),
        0,
      );

      assert.deepEqual(await counts(client), baseline);

      console.log(`${kind}: rollback and baseline preservation PASS`);
    } finally {
      await client.$disconnect();
    }
  }, 45000);
}