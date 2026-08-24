import { Prisma, type PrismaClient } from "@prisma/client";
import {
  PersistenceConflictError,
  type IdempotencyRecord,
  type PersistedCart,
  type PersistedEvent,
  type PersistedTransaction,
} from "./foundation/commerce/persistence.ts";
import {
  paymentAttemptTransitionIsAllowed,
  paymentTransitionIsAllowed,
  type PaymentAttemptState,
  type PaymentState,
} from "./foundation/commerce/core.ts";

type Client = PrismaClient | Prisma.TransactionClient;
type Json = Prisma.InputJsonValue;
const json = (value: Readonly<Record<string, unknown>>): Json =>
  JSON.parse(JSON.stringify(value)) as Json;
const now = () => new Date();

export type PrismaCart = PersistedCart & Readonly<{
  ownerKind: "GUEST" | "ACCOUNT";
  ownerRef: string;
  state?: string;
}>;
export type PrismaCheckout = Readonly<{
  tenantId: string;
  id: string;
  cartId: string;
  cartVersion: number;
  state: string;
  idempotencyKey: string;
  fingerprint: string;
  readiness: Readonly<Record<string, unknown>>;
  expiresAt: Date;
}>;
export type PrismaOrder = PersistedTransaction & Readonly<{
  checkoutId: string;
  cartVersion: number;
  orderState: string;
  paymentState: string;
  fulfillmentState: string;
  productionState: string;
  shipmentState: string;
  subtotalMinor: number;
  currency: string;
  items: readonly Readonly<{
    id: string;
    snapshot: Readonly<Record<string, unknown>>;
  }>[];
}>;
export type PrismaOperation = Readonly<{
  tenantId: string;
  id: string;
  orderId: string;
  kind: string;
  provider?: string;
  idempotencyKey: string;
  state: string;
  reconciliation: string;
  diagnostic?: Readonly<Record<string, unknown>>;
}>;
export type PrismaPayment = Readonly<{
  tenantId: string;
  id: string;
  checkoutId: string;
  orderId?: string;
  state: string;
}>;
export type PrismaPaymentAttempt = Readonly<{
  tenantId: string;
  id: string;
  paymentId: string;
  checkoutId: string;
  orderId?: string;
  operationId?: string;
  sequence: number;
  provider: string;
  method: string;
  origin: "INITIAL" | "METHOD_SWITCH" | "RETRY";
  previousAttemptId?: string;
  state: string;
  providerRef?: string;
  idempotencyKey: string;
  reconciliation: string;
}>;
export const PROVIDER_EVENT_DISPOSITIONS = [
  "APPLIED",
  "DUPLICATE",
  "IGNORED_STALE",
  "IGNORED_REDUNDANT",
  "FLAGGED_IMPOSSIBLE",
  "IGNORED_UNMAPPED",
] as const;
export type ProviderEventDisposition = (typeof PROVIDER_EVENT_DISPOSITIONS)[number];
export type PrismaProviderPaymentEvent = Readonly<{
  tenantId: string;
  provider: string;
  providerEventId: string;
  providerObjectId: string;
  eventType: string;
  paymentId: string;
  attemptId: string;
  orderId?: string;
  targetAttemptState?: PaymentAttemptState;
  targetPaymentState?: PaymentState | "UNKNOWN";
  providerOccurredAt: Date;
  diagnostic?: Readonly<Record<string, unknown>>;
  canonicalEvent: PersistedEvent;
}>;
export type PrismaPaymentAttemptEvidence = Readonly<{
  tenantId: string;
  provider: string;
  paymentId: string;
  attemptId: string;
  providerReference?: string;
  state: PaymentAttemptState;
  paymentState?: PaymentState | "UNKNOWN";
  reconciliation: string;
  canonicalEvent: PersistedEvent;
}>;

const assertTenant = (tenantId: string, ...candidates: string[]) => {
  if (!tenantId.trim() || candidates.some((candidate) => candidate !== tenantId)) {
    throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
  }
};

/** PostgreSQL implementation of the V1D persistence boundary. No Commerce caller imports Prisma types. */
export class PrismaCommerceAdapter {
  constructor(private readonly client: PrismaClient) {}

  private async withTransaction<T>(
    work: (client: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.client.$transaction(work);
  }

  async getCart(tenantId: string, id: string): Promise<PersistedCart | null> {
    const cart = await this.client.commerceCart.findFirst({ where: { tenantId, id } });
    return cart
      ? Object.freeze({
        tenantId: cart.tenantId,
        id: cart.id,
        version: cart.version,
        snapshot: cart.snapshot as Record<string, unknown>,
      })
      : null;
  }

  async saveCart(input: PrismaCart, expectedVersion?: number): Promise<PersistedCart> {
    const state = input.state ?? "ACTIVE";
    const snapshot = json(input.snapshot);
    if (expectedVersion === undefined) {
      try {
        const saved = await this.client.commerceCart.create({
          data: {
            tenantId: input.tenantId,
            id: input.id,
            ownerKind: input.ownerKind,
            ownerRef: input.ownerRef,
            state,
            version: input.version,
            snapshot,
            createdAt: now(),
            updatedAt: now(),
          },
        });
        return Object.freeze({
          tenantId: saved.tenantId,
          id: saved.id,
          version: saved.version,
          snapshot: saved.snapshot as Record<string, unknown>,
        });
      } catch (error) {
        if ((error as { code?: string }).code === "P2002") {
          throw new PersistenceConflictError("STALE_VERSION");
        }
        throw error;
      }
    }
    const result = await this.client.commerceCart.updateMany({
      where: { tenantId: input.tenantId, id: input.id, version: expectedVersion },
      data: {
        ownerKind: input.ownerKind,
        ownerRef: input.ownerRef,
        state,
        snapshot,
        version: { increment: 1 },
        updatedAt: now(),
      },
    });
    if (result.count !== 1) throw new PersistenceConflictError("STALE_VERSION");
    return (await this.getCart(input.tenantId, input.id))!;
  }

  async submitCheckout(input: PrismaCheckout): Promise<PrismaCheckout> {
    const cart = await this.client.commerceCart.findFirst({
      where: { tenantId: input.tenantId, id: input.cartId },
      select: { id: true },
    });
    if (!cart) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
    try {
      await this.client.commerceCheckoutSession.create({
        data: {
          tenantId: input.tenantId,
          id: input.id,
          cartId: input.cartId,
          cartVersion: input.cartVersion,
          state: input.state,
          idempotencyKey: input.idempotencyKey,
          readiness: json({ fingerprint: input.fingerprint, ...input.readiness }),
          expiresAt: input.expiresAt,
          createdAt: now(),
          updatedAt: now(),
        },
      });
      return input;
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const saved = await this.client.commerceCheckoutSession.findUniqueOrThrow({
        where: {
          tenantId_idempotencyKey: {
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if ((saved.readiness as { fingerprint?: string }).fingerprint !== input.fingerprint) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return Object.freeze({
        tenantId: saved.tenantId,
        id: saved.id,
        cartId: saved.cartId,
        cartVersion: saved.cartVersion,
        state: saved.state,
        idempotencyKey: saved.idempotencyKey,
        fingerprint: input.fingerprint,
        readiness: saved.readiness as Record<string, unknown>,
        expiresAt: saved.expiresAt,
      });
    }
  }

  async claimIdempotency(
    record: IdempotencyRecord,
    client: Client = this.client,
  ): Promise<IdempotencyRecord> {
    try {
      const saved = await client.commerceIdempotency.create({
        data: {
          tenantId: record.tenantId,
          key: record.key,
          operation: record.operation,
          fingerprint: record.fingerprint,
          state: record.state,
          result: record.result ? json(record.result) : undefined,
          createdAt: now(),
          updatedAt: now(),
        },
      });
      return Object.freeze({
        tenantId: saved.tenantId,
        key: saved.key,
        operation: saved.operation,
        fingerprint: saved.fingerprint,
        state: saved.state as IdempotencyRecord["state"],
        result: saved.result as Record<string, unknown> | undefined,
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002" || client !== this.client) throw error;
      const saved = await client.commerceIdempotency.findUniqueOrThrow({
        where: { tenantId_key: { tenantId: record.tenantId, key: record.key } },
      });
      if (saved.operation !== record.operation || saved.fingerprint !== record.fingerprint) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return Object.freeze({
        tenantId: saved.tenantId,
        key: saved.key,
        operation: saved.operation,
        fingerprint: saved.fingerprint,
        state: saved.state as IdempotencyRecord["state"],
        result: saved.result as Record<string, unknown> | undefined,
      });
    }
  }

  async createOrder(
    input: PrismaOrder & Readonly<{ idempotency: IdempotencyRecord; event: PersistedEvent }>,
  ): Promise<IdempotencyRecord> {
    assertTenant(input.tenantId, input.idempotency.tenantId, input.event.scope.tenantId);
    const existing = async () => {
      const saved = await this.client.commerceIdempotency.findUniqueOrThrow({
        where: {
          tenantId_key: { tenantId: input.tenantId, key: input.idempotency.key },
        },
      });
      if (
        saved.operation !== input.idempotency.operation
        || saved.fingerprint !== input.idempotency.fingerprint
      ) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return Object.freeze({
        tenantId: saved.tenantId,
        key: saved.key,
        operation: saved.operation,
        fingerprint: saved.fingerprint,
        state: saved.state as IdempotencyRecord["state"],
        result: saved.result as Record<string, unknown> | undefined,
      });
    };
    try {
      return await this.withTransaction(async (client) => {
        const prior = await client.commerceIdempotency.findUnique({
          where: {
            tenantId_key: { tenantId: input.tenantId, key: input.idempotency.key },
          },
        });
        if (prior) return existing();
        await this.claimIdempotency(input.idempotency, client);
        await client.commerceOrder.create({
          data: {
            tenantId: input.tenantId,
            id: input.id,
            checkoutId: input.checkoutId,
            cartVersion: input.cartVersion,
            orderState: input.orderState,
            paymentState: input.paymentState,
            fulfillmentState: input.fulfillmentState,
            productionState: input.productionState,
            shipmentState: input.shipmentState,
            subtotalMinor: input.subtotalMinor,
            currency: input.currency,
            snapshot: json(input.snapshot),
            createdAt: now(),
            updatedAt: now(),
            items: {
              create: input.items.map((item) => ({
                tenantId: input.tenantId,
                id: item.id,
                snapshot: json(item.snapshot),
              })),
            },
          },
        });
        await this.appendEvent(input.event, client);
        await client.commerceIdempotency.update({
          where: {
            tenantId_key: { tenantId: input.tenantId, key: input.idempotency.key },
          },
          data: { result: json({ orderId: input.id }), updatedAt: now() },
        });
        return Object.freeze({ ...input.idempotency, result: { orderId: input.id } });
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return existing();
    }
  }

  async executeOperation(
    input: PrismaOperation & Readonly<{ event: PersistedEvent }>,
  ): Promise<PrismaOperation> {
    assertTenant(input.tenantId, input.event.scope.tenantId);
    const project = (saved: {
      tenantId: string;
      id: string;
      orderId: string;
      kind: string;
      provider: string | null;
      idempotencyKey: string;
      state: string;
      reconciliation: string;
      diagnostic: Prisma.JsonValue | null;
    }) => Object.freeze({
      tenantId: saved.tenantId,
      id: saved.id,
      orderId: saved.orderId,
      kind: saved.kind,
      provider: saved.provider ?? undefined,
      idempotencyKey: saved.idempotencyKey,
      state: saved.state,
      reconciliation: saved.reconciliation,
      diagnostic: saved.diagnostic as Record<string, unknown> | undefined,
    });
    try {
      return await this.withTransaction(async (client) => {
        const existing = await client.commerceOperation.findUnique({
          where: {
            tenantId_idempotencyKey: {
              tenantId: input.tenantId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (existing) {
          if (existing.orderId !== input.orderId || existing.kind !== input.kind) {
            throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
          }
          return project(existing);
        }
        const saved = await client.commerceOperation.create({
          data: {
            tenantId: input.tenantId,
            id: input.id,
            orderId: input.orderId,
            kind: input.kind,
            provider: input.provider,
            idempotencyKey: input.idempotencyKey,
            state: input.state,
            reconciliation: input.reconciliation,
            version: 1,
            diagnostic: input.diagnostic ? json(input.diagnostic) : undefined,
            createdAt: now(),
            updatedAt: now(),
          },
        });
        await this.appendEvent({ ...input.event, transactionId: input.orderId }, client);
        return project(saved);
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const existing = await this.client.commerceOperation.findUniqueOrThrow({
        where: {
          tenantId_idempotencyKey: {
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing.orderId !== input.orderId || existing.kind !== input.kind) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return project(existing);
    }
  }

  async reconcileOperation(
    tenantId: string,
    idempotencyKey: string,
    state: string,
    reconciliation: string,
  ): Promise<void> {
    const result = await this.client.commerceOperation.updateMany({
      where: { tenantId, idempotencyKey },
      data: { state, reconciliation, version: { increment: 1 }, updatedAt: now() },
    });
    if (result.count !== 1) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
  }

  async appendEvent(event: PersistedEvent, client: Client = this.client): Promise<boolean> {
    try {
      await client.commerceEvent.create({
        data: {
          tenantId: event.scope.tenantId,
          id: event.eventId,
          orderId: event.transactionId,
          eventType: event.eventType,
          eventVersion: event.eventVersion,
          sourceModule: event.sourceModule,
          resourceType: event.resource.type,
          resourceId: event.resource.id,
          correlationId: event.correlationId,
          causationId: event.causationId,
          severity: event.severity,
          classification: event.classification,
          sequence: event.sequence,
          occurredAt: new Date(event.occurredAt),
          provenance: json(event.provenance),
          metadata: json(event.metadata),
          restrictedContextRef: event.restrictedContextRef,
          payload: event.payload ? json(event.payload) : undefined,
        },
      });
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return false;
      throw error;
    }
  }

  async applyLifecycleEvent(
    input: PersistedEvent & Readonly<{
      field: "orderState" | "paymentState" | "fulfillmentState" | "productionState" | "shipmentState";
      state: string;
    }>,
  ): Promise<boolean> {
    return this.withTransaction(async (client) => {
      const latest = await client.commerceEvent.findFirst({
        where: {
          tenantId: input.scope.tenantId,
          orderId: input.transactionId,
          eventType: input.eventType,
        },
        orderBy: { sequence: "desc" },
      });
      if (latest && latest.sequence >= input.sequence) return false;
      if (!await this.appendEvent(input, client)) return false;
      const result = await client.commerceOrder.updateMany({
        where: { tenantId: input.scope.tenantId, id: input.transactionId },
        data: { [input.field]: input.state, updatedAt: now() },
      });
      if (result.count !== 1) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
      return true;
    });
  }

  async saveReview(input: Readonly<{
    tenantId: string;
    id: string;
    orderId: string;
    operationId?: string;
    reason: string;
    customerActionRequired?: boolean;
    operatorActionRequired: boolean;
  }>): Promise<void> {
    const existing = await this.client.commerceManualReview.findUnique({
      where: { id: input.id },
    });
    if (existing) {
      if (existing.tenantId !== input.tenantId) {
        throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
      }
      return;
    }
    await this.client.commerceManualReview.create({
      data: {
        tenantId: input.tenantId,
        id: input.id,
        orderId: input.orderId,
        operationId: input.operationId,
        reason: input.reason,
        status: "OPEN",
        customerActionRequired: input.customerActionRequired ?? false,
        operatorActionRequired: input.operatorActionRequired,
        createdAt: now(),
        updatedAt: now(),
      },
    });
  }

  async createPayment(input: PrismaPayment): Promise<PrismaPayment> {
    try {
      const saved = await this.client.commercePayment.create({
        data: { ...input, createdAt: now(), updatedAt: now() },
      });
      return Object.freeze({ ...input, state: saved.state });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const saved = await this.client.commercePayment.findUnique({
        where: {
          tenantId_checkoutId: { tenantId: input.tenantId, checkoutId: input.checkoutId },
        },
      });
      if (!saved || saved.id !== input.id) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return Object.freeze({
        tenantId: saved.tenantId,
        id: saved.id,
        checkoutId: saved.checkoutId,
        orderId: saved.orderId ?? undefined,
        state: saved.state,
      });
    }
  }

  async getPayment(tenantId: string, id: string): Promise<PrismaPayment | null> {
    const saved = await this.client.commercePayment.findFirst({ where: { tenantId, id } });
    return saved ? Object.freeze({
      tenantId: saved.tenantId,
      id: saved.id,
      checkoutId: saved.checkoutId,
      orderId: saved.orderId ?? undefined,
      state: saved.state,
    }) : null;
  }

  async getPaymentAttempt(tenantId: string, id: string): Promise<PrismaPaymentAttempt | null> {
    const saved = await this.client.commercePaymentAttempt.findFirst({ where: { tenantId, id } });
    return saved ? Object.freeze({
      tenantId: saved.tenantId,
      id: saved.id,
      paymentId: saved.paymentId,
      checkoutId: saved.checkoutId,
      orderId: saved.orderId ?? undefined,
      operationId: saved.operationId ?? undefined,
      sequence: saved.sequence,
      provider: saved.provider,
      method: saved.method,
      origin: saved.origin as PrismaPaymentAttempt["origin"],
      previousAttemptId: saved.previousAttemptId ?? undefined,
      state: saved.state,
      providerRef: saved.providerRef ?? undefined,
      idempotencyKey: saved.idempotencyKey,
      reconciliation: saved.reconciliation,
    }) : null;
  }

  async createPaymentAttempt(
    input: PrismaPaymentAttempt & Readonly<{ event: PersistedEvent }>,
  ): Promise<PrismaPaymentAttempt> {
    assertTenant(input.tenantId, input.event.scope.tenantId);
    const project = (saved: {
      tenantId: string;
      id: string;
      paymentId: string;
      checkoutId: string;
      orderId: string | null;
      operationId: string | null;
      sequence: number;
      provider: string;
      method: string;
      origin: string;
      previousAttemptId: string | null;
      state: string;
      providerRef: string | null;
      idempotencyKey: string;
      reconciliation: string;
    }): PrismaPaymentAttempt => Object.freeze({
      tenantId: saved.tenantId,
      id: saved.id,
      paymentId: saved.paymentId,
      checkoutId: saved.checkoutId,
      orderId: saved.orderId ?? undefined,
      operationId: saved.operationId ?? undefined,
      sequence: saved.sequence,
      provider: saved.provider,
      method: saved.method,
      origin: saved.origin as PrismaPaymentAttempt["origin"],
      previousAttemptId: saved.previousAttemptId ?? undefined,
      state: saved.state,
      providerRef: saved.providerRef ?? undefined,
      idempotencyKey: saved.idempotencyKey,
      reconciliation: saved.reconciliation,
    });
    try {
      return await this.withTransaction(async (client) => {
        const payment = await client.commercePayment.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.paymentId,
            checkoutId: input.checkoutId,
          },
          select: { id: true },
        });
        if (!payment) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
        const existing = await client.commercePaymentAttempt.findUnique({
          where: {
            tenantId_idempotencyKey: {
              tenantId: input.tenantId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (existing) {
          if (
            existing.paymentId !== input.paymentId
            || existing.provider !== input.provider
            || existing.method !== input.method
          ) {
            throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
          }
          return project(existing);
        }
        const saved = await client.commercePaymentAttempt.create({
          data: {
            tenantId: input.tenantId,
            id: input.id,
            paymentId: input.paymentId,
            checkoutId: input.checkoutId,
            orderId: input.orderId,
            operationId: input.operationId,
            sequence: input.sequence,
            provider: input.provider,
            method: input.method,
            origin: input.origin,
            previousAttemptId: input.previousAttemptId,
            state: input.state,
            providerRef: input.providerRef,
            idempotencyKey: input.idempotencyKey,
            reconciliation: input.reconciliation,
            createdAt: now(),
            updatedAt: now(),
          },
        });
        await this.appendEvent(input.event, client);
        return project(saved);
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const saved = await this.client.commercePaymentAttempt.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (!saved) throw error;
      if (
        saved.paymentId !== input.paymentId
        || saved.provider !== input.provider
        || saved.method !== input.method
      ) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      return project(saved);
    }
  }

  async paymentAttempts(tenantId: string, paymentId: string) {
    return this.client.commercePaymentAttempt.findMany({
      where: { tenantId, paymentId },
      orderBy: { sequence: "asc" },
    });
  }

  async applyPaymentAttemptEvidence(input: PrismaPaymentAttemptEvidence): Promise<"APPLIED" | "DUPLICATE"> {
    assertTenant(input.tenantId, input.canonicalEvent.scope.tenantId);
    return this.withTransaction(async (client) => {
      const priorEvent = await client.commerceEvent.findUnique({
        where: { id: input.canonicalEvent.eventId },
      });
      if (priorEvent) {
        if (priorEvent.tenantId !== input.tenantId) {
          throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
        }
        return "DUPLICATE";
      }
      const attempt = await client.commercePaymentAttempt.findFirst({
        where: {
          tenantId: input.tenantId,
          id: input.attemptId,
          paymentId: input.paymentId,
          provider: input.provider,
        },
      });
      const payment = await client.commercePayment.findFirst({
        where: { tenantId: input.tenantId, id: input.paymentId },
      });
      if (!attempt || !payment) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
      if (
        attempt.providerRef
        && input.providerReference
        && attempt.providerRef !== input.providerReference
      ) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      const currentAttemptState = attempt.state as PaymentAttemptState;
      if (
        currentAttemptState !== input.state
        && !paymentAttemptTransitionIsAllowed(currentAttemptState, input.state)
      ) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      const currentPaymentState = payment.state as PaymentState | "UNKNOWN";
      const paymentAllowed = !input.paymentState
        || currentPaymentState === input.paymentState
        || input.paymentState === "UNKNOWN"
        || currentPaymentState === "UNKNOWN"
        || paymentTransitionIsAllowed(currentPaymentState, input.paymentState);
      if (!paymentAllowed) throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      if (!await this.appendEvent(input.canonicalEvent, client)) {
        throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
      }
      await client.commercePaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          state: input.state,
          providerRef: input.providerReference ?? attempt.providerRef,
          reconciliation: input.reconciliation,
          updatedAt: now(),
        },
      });
      if (input.paymentState) {
        await client.commercePayment.update({
          where: { id: payment.id },
          data: { state: input.paymentState, updatedAt: now() },
        });
        if (attempt.orderId) {
          const changed = await client.commerceOrder.updateMany({
            where: { tenantId: input.tenantId, id: attempt.orderId },
            data: { paymentState: input.paymentState, updatedAt: now() },
          });
          if (changed.count !== 1) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
        }
      }
      return "APPLIED";
    });
  }

  async applyProviderPaymentEvent(
    input: PrismaProviderPaymentEvent,
  ): Promise<ProviderEventDisposition> {
    assertTenant(input.tenantId, input.canonicalEvent.scope.tenantId);
    const duplicate = async (): Promise<ProviderEventDisposition> => {
      const existing = await this.client.commerceProviderEvent.findUnique({
        where: {
          provider_providerEventId: {
            provider: input.provider,
            providerEventId: input.providerEventId,
          },
        },
      });
      if (!existing) throw new PersistenceConflictError("REPOSITORY_UNAVAILABLE");
      if (existing.tenantId !== input.tenantId) {
        throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
      }
      return "DUPLICATE";
    };

    try {
      return await this.withTransaction(async (client) => {
        const replay = await client.commerceProviderEvent.findUnique({
          where: {
            provider_providerEventId: {
              provider: input.provider,
              providerEventId: input.providerEventId,
            },
          },
        });
        if (replay) {
          if (replay.tenantId !== input.tenantId) {
            throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
          }
          return "DUPLICATE";
        }

        const attempt = await client.commercePaymentAttempt.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.attemptId,
            paymentId: input.paymentId,
            provider: input.provider,
            providerRef: input.providerObjectId,
          },
        });
        if (!attempt) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");

        const payment = await client.commercePayment.findFirst({
          where: { tenantId: input.tenantId, id: input.paymentId },
        });
        if (!payment) throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
        if ((attempt.orderId ?? undefined) !== input.orderId) {
          throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
        }

        let disposition: ProviderEventDisposition;
        const currentAttemptState = attempt.state as PaymentAttemptState;
        const currentPaymentState = payment.state as PaymentState | "UNKNOWN";
        if (!input.targetAttemptState) {
          disposition = "IGNORED_UNMAPPED";
        } else if (
          attempt.providerOccurredAt
          && input.providerOccurredAt.getTime() < attempt.providerOccurredAt.getTime()
        ) {
          disposition = "IGNORED_STALE";
        } else if (
          currentAttemptState === input.targetAttemptState
          && (!input.targetPaymentState || currentPaymentState === input.targetPaymentState)
        ) {
          disposition = "IGNORED_REDUNDANT";
        } else {
          const attemptAllowed = paymentAttemptTransitionIsAllowed(
            currentAttemptState,
            input.targetAttemptState,
          );
          const paymentAllowed = !input.targetPaymentState
            || currentPaymentState === input.targetPaymentState
            || (
              currentPaymentState !== "UNKNOWN"
              && input.targetPaymentState !== "UNKNOWN"
              && paymentTransitionIsAllowed(currentPaymentState, input.targetPaymentState)
            );
          disposition = attemptAllowed && paymentAllowed ? "APPLIED" : "FLAGGED_IMPOSSIBLE";
        }

        await client.commerceProviderEvent.create({
          data: {
            tenantId: input.tenantId,
            id: `${input.provider}:${input.providerEventId}`,
            provider: input.provider,
            providerEventId: input.providerEventId,
            providerObjectId: input.providerObjectId,
            eventType: input.eventType,
            paymentId: input.paymentId,
            attemptId: input.attemptId,
            orderId: input.orderId,
            disposition,
            targetAttemptState: input.targetAttemptState,
            targetPaymentState: input.targetPaymentState,
            providerOccurredAt: input.providerOccurredAt,
            receivedAt: now(),
            diagnostic: input.diagnostic ? json(input.diagnostic) : undefined,
          },
        });

        if (disposition === "APPLIED") {
          if (!await this.appendEvent(input.canonicalEvent, client)) {
            throw new PersistenceConflictError("IDEMPOTENCY_CONFLICT");
          }
          await client.commercePaymentAttempt.update({
            where: { id: attempt.id },
            data: {
              state: input.targetAttemptState,
              reconciliation: "FINAL",
              providerOccurredAt: input.providerOccurredAt,
              updatedAt: now(),
            },
          });
          if (input.targetPaymentState) {
            await client.commercePayment.update({
              where: { id: payment.id },
              data: { state: input.targetPaymentState, updatedAt: now() },
            });
            if (input.orderId) {
              const changed = await client.commerceOrder.updateMany({
                where: { tenantId: input.tenantId, id: input.orderId },
                data: { paymentState: input.targetPaymentState, updatedAt: now() },
              });
              if (changed.count !== 1) {
                throw new PersistenceConflictError("TENANT_SCOPE_MISMATCH");
              }
            }
          }
        } else if (disposition === "IGNORED_REDUNDANT") {
          await client.commercePaymentAttempt.update({
            where: { id: attempt.id },
            data: { providerOccurredAt: input.providerOccurredAt, updatedAt: now() },
          });
        }
        return disposition;
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return duplicate();
      throw error;
    }
  }

  async providerEvents(tenantId: string, attemptId: string) {
    return this.client.commerceProviderEvent.findMany({
      where: { tenantId, attemptId },
      orderBy: [{ providerOccurredAt: "asc" }, { receivedAt: "asc" }],
    });
  }

  async events(tenantId: string, orderId: string) {
    return this.client.commerceEvent.findMany({
      where: { tenantId, orderId },
      orderBy: [{ sequence: "asc" }, { occurredAt: "asc" }],
    });
  }

  async reviews(tenantId: string, orderId: string) {
    return this.client.commerceManualReview.findMany({
      where: { tenantId, orderId },
      orderBy: { createdAt: "asc" },
    });
  }

  async getOrder(tenantId: string, id: string) {
    return this.client.commerceOrder.findFirst({
      where: { tenantId, id },
      include: { items: { orderBy: { id: "asc" } } },
    });
  }
}
