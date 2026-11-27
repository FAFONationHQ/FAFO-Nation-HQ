import { createPlatformEvent, type PlatformEventEnvelope } from "../events.ts";
import {
  canonicalModuleId,
  resolveFoundationModules,
  type CanonicalModuleId,
  type ModuleHealthRepository,
  type ModuleManifestV1,
} from "../modules.ts";
import type { ControlPlaneAuthoritySubject } from "../control-plane-authorization.ts";
import { controlPlaneCanonicalRegistry } from "../fafo-composition.ts";
import type { OpsEventIngestionPort } from "../ops.ts";
import {
  paymentCapabilityIsAdmittedFromDurable,
  type PaymentOrchestrationCapability,
} from "../payment-admission.ts";
import { tenantScope } from "../scope.ts";
import type { Money } from "../money.ts";
import {
  checkoutSessionId,
  idempotencyKey,
  paymentAttemptId,
  paymentId,
  type PaymentAttemptOrigin,
  type PaymentAttemptState,
  type PaymentProviderAdapter,
  type PaymentState,
  type ProviderAuthorizationRequest,
  type ProviderCaptureRequest,
  type ProviderPaymentEvidence,
} from "./core.ts";
import { createCheckoutFunnelEvent, type CheckoutFunnelAction, type CheckoutFunnelOutcome } from "./observability.ts";
import type { PersistedEvent } from "./persistence.ts";

export type RuntimePayment = Readonly<{
  tenantId: string;
  id: string;
  checkoutId: string;
  orderId?: string;
  state: string;
}>;

export type RuntimePaymentAttempt = Readonly<{
  tenantId: string;
  id: string;
  paymentId: string;
  checkoutId: string;
  orderId?: string;
  operationId?: string;
  sequence: number;
  provider: string;
  method: string;
  origin: PaymentAttemptOrigin;
  previousAttemptId?: string;
  state: string;
  providerRef?: string;
  idempotencyKey: string;
  reconciliation: string;
}>;

export interface PaymentRuntimePersistence {
  createPayment(input: RuntimePayment): Promise<RuntimePayment>;
  createPaymentAttempt(input: RuntimePaymentAttempt & Readonly<{ event: PersistedEvent }>): Promise<RuntimePaymentAttempt>;
  getPaymentAttempt(tenantId: string, id: string): Promise<RuntimePaymentAttempt | null>;
  applyPaymentAttemptEvidence(input: Readonly<{
    tenantId: string;
    provider: string;
    paymentId: string;
    attemptId: string;
    providerReference?: string;
    state: PaymentAttemptState;
    paymentState?: PaymentState | "UNKNOWN";
    reconciliation: string;
    canonicalEvent: PersistedEvent;
  }>): Promise<"APPLIED" | "DUPLICATE">;
  appendEvent(event: PersistedEvent): Promise<boolean>;
}

export type RegisteredPaymentProvider = Readonly<{
  manifest: ModuleManifestV1;
  adapter: PaymentProviderAdapter;
  admission?: PaymentProviderAdmission;
}>;

export type PaymentProviderAdmissionRequest = Readonly<{
  tenantId: string;
  capability: "commerce.payment-authorization" | "commerce.payment-capture" | "commerce.payment-reconciliation";
}>;

export type PaymentProviderAdmission = (
  request: PaymentProviderAdmissionRequest,
) => Promise<boolean>;

export class PaymentProviderAdmissionError extends Error {
  readonly code = "PAYMENT_PROVIDER_NOT_ADMITTED" as const;

  constructor(
    readonly provider: string,
    readonly tenantId: string,
    readonly capability: string,
  ) {
    super(`Selected provider ${provider} does not admit ${capability} for tenant ${tenantId}.`);
    this.name = "PaymentProviderAdmissionError";
  }
}

export type PaymentContainmentAuthorityTarget = Readonly<{
  tenantId: string;
  canonicalModuleId: CanonicalModuleId;
  capabilityId: "commerce.payment-authorization" | "commerce.payment-capture" | "commerce.payment-reconciliation";
}>;

export type PaymentContainmentAuthorityResolver = (
  target: PaymentContainmentAuthorityTarget,
) => ControlPlaneAuthoritySubject | null | undefined;

export class PaymentOrchestrationAdmissionError extends Error {
  readonly code = "PAYMENT_ORCHESTRATION_NOT_ADMITTED" as const;

  constructor(
    readonly tenantId: string,
    readonly capability: PaymentOrchestrationCapability,
  ) {
    super(`MOD-0030 does not admit ${capability} for tenant ${tenantId}.`);
    this.name = "PaymentOrchestrationAdmissionError";
  }
}

/** Runtime registration validates module dependencies before exposing a provider adapter. */
export class PaymentProviderRegistry {
  private readonly providers = new Map<string, RegisteredPaymentProvider>();
  readonly composition;

  constructor(registrations: readonly RegisteredPaymentProvider[]) {
    this.composition = resolveFoundationModules([
      { id: "payments", enabled: true, capabilities: ["commerce.payments"] },
      ...registrations.map(({ manifest }) => ({
        id: manifest.id,
        enabled: true,
        requiredModules: manifest.dependencies?.required,
        optionalModules: manifest.dependencies?.optional,
        capabilities: manifest.capabilities,
      })),
    ]);
    for (const registration of registrations) {
      const provider = registration.adapter.provider.trim();
      if (!provider || this.providers.has(provider)) {
        throw new Error(`Duplicate or invalid payment provider registration: ${provider}`);
      }
      this.providers.set(provider, Object.freeze(registration));
    }
  }

  require(provider: string): RegisteredPaymentProvider {
    const registration = this.providers.get(provider);
    if (!registration) throw new Error(`Payment provider is not registered: ${provider}`);
    return registration;
  }

  async requireAdmitted(
    provider: string,
    request: PaymentProviderAdmissionRequest,
  ): Promise<RegisteredPaymentProvider> {
    const registration = this.require(provider);
    const canonicalId = canonicalModuleId(controlPlaneCanonicalRegistry, registration.manifest.id);
    const canonicalManifest = canonicalId
      ? controlPlaneCanonicalRegistry.manifests.get(canonicalId)
      : undefined;
    if (!canonicalManifest) return registration;
    if (
      canonicalManifest.implementation.providerBinding.kind !== "PROVIDER_BOUND"
      || canonicalManifest.implementation.providerBinding.provider !== provider
      || !registration.admission
      || !await registration.admission(request)
    ) {
      throw new PaymentProviderAdmissionError(
        provider,
        request.tenantId,
        request.capability,
      );
    }
    return registration;
  }

  manifests(): readonly ModuleManifestV1[] {
    return Object.freeze([...this.providers.values()].map(({ manifest }) => manifest));
  }
}

export type PaymentAuthorizationInput = Readonly<{
  tenantId: string;
  paymentId: string;
  checkoutId: string;
  orderId?: string;
  attemptId: string;
  sequence: number;
  provider: string;
  method: string;
  origin: PaymentAttemptOrigin;
  previousAttemptId?: string;
  amount: Money;
  paymentMethodReference: string;
  idempotencyKey: string;
  occurredAt: string;
}>;

export type PaymentCaptureInput = Readonly<{
  tenantId: string;
  paymentId: string;
  attemptId: string;
  provider: string;
  providerReference: string;
  idempotencyKey: string;
  occurredAt: string;
}>;

const paymentState = (state: PaymentAttemptState): PaymentState | "UNKNOWN" | undefined => {
  switch (state) {
    case "REQUIRES_ACTION": return "REQUIRES_ACTION";
    case "AUTHORIZED": return "AUTHORIZED";
    case "CAPTURED": return "CAPTURED";
    case "DECLINED":
    case "TECHNICAL_FAILURE": return "FAILED";
    case "UNKNOWN": return "UNKNOWN";
    case "CANCELLED": return "CANCELLED";
    default: return undefined;
  }
};

const persisted = (
  envelope: PlatformEventEnvelope,
  transactionId: string,
  sequence: number,
  payload?: Readonly<Record<string, unknown>>,
): PersistedEvent => Object.freeze({
  ...envelope,
  scope: envelope.scope as Readonly<{ kind: "TENANT"; tenantId: string }>,
  transactionId,
  sequence,
  payload,
});

const operationalCondition = (state: PaymentAttemptState) => {
  if (state === "DECLINED") return "DECLINE";
  if (state === "TECHNICAL_FAILURE") return "TECHNICAL_FAILURE";
  if (state === "UNKNOWN") return "UNKNOWN_OUTCOME";
  return undefined;
};

/** One provider-neutral server payment boundary; provider details remain inside registered adapters. */
export class PaymentOrchestrationService {
  constructor(
    readonly registry: PaymentProviderRegistry,
    private readonly persistence: PaymentRuntimePersistence,
    private readonly health: ModuleHealthRepository,
    private readonly ops: OpsEventIngestionPort,
    private readonly containmentAuthority?: PaymentContainmentAuthorityResolver,
  ) {}

  private async requireAdmission(
    tenantId: string,
    capability: PaymentOrchestrationCapability,
  ): Promise<void> {
    if (!await paymentCapabilityIsAdmittedFromDurable(this.health, tenantId, capability)) {
      throw new PaymentOrchestrationAdmissionError(tenantId, capability);
    }
  }

  private async emitTelemetry(
    input: Pick<PaymentAuthorizationInput, "tenantId" | "paymentId" | "checkoutId" | "attemptId" | "sequence" | "provider" | "method" | "occurredAt">,
    action: CheckoutFunnelAction,
    phase: number,
    outcome?: CheckoutFunnelOutcome,
  ) {
    const event = createCheckoutFunnelEvent({
      eventId: `${input.attemptId}:telemetry:${action.toLowerCase()}`,
      action,
      outcome,
      occurredAt: input.occurredAt,
      scope: tenantScope(input.tenantId),
      checkoutId: input.checkoutId,
      correlationId: input.paymentId,
      provider: input.provider,
      method: input.method,
    });
    await this.persistence.appendEvent(persisted(
      event,
      input.paymentId,
      input.sequence * 100 + phase,
      { paymentAttemptId: input.attemptId },
    ));
  }

  private async emitOps(
    registration: RegisteredPaymentProvider,
    input: Pick<PaymentAuthorizationInput, "tenantId" | "paymentId" | "attemptId" | "provider" | "occurredAt">,
    state: PaymentAttemptState,
    failureCode?: string,
    systemic = false,
  ) {
    const condition = systemic ? "SYSTEMIC_FAILURE" : operationalCondition(state);
    if (!condition) return;
    await this.ops.ingest(createPlatformEvent({
      eventId: `${input.attemptId}:ops:${condition.toLowerCase()}`,
      eventType: `commerce.payment.provider_${condition.toLowerCase()}`,
      eventVersion: 1,
      occurredAt: input.occurredAt,
      sourceModule: registration.manifest.id,
      scope: tenantScope(input.tenantId),
      resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
      correlationId: input.paymentId,
      severity: systemic ? "CODE_RED" : state === "DECLINED" ? "GENERAL" : "RED_FLAG",
      classification: "OPERATIONAL",
      metadata: { provider: input.provider, condition, failureCode },
      provenance: { kind: "SYSTEM" },
    }));
  }

  private async contain(
    registration: RegisteredPaymentProvider,
    input: Pick<PaymentAuthorizationInput, "tenantId" | "paymentId" | "attemptId" | "provider" | "occurredAt">,
    reasonCode: string,
    capabilityId: PaymentContainmentAuthorityTarget["capabilityId"],
  ) {
    const canonicalModuleIdValue = canonicalModuleId(
      controlPlaneCanonicalRegistry,
      registration.manifest.id,
    );
    if (!canonicalModuleIdValue) {
      throw new Error(`Payment provider has no canonical Control Plane identity: ${registration.manifest.id}`);
    }
    const current = await this.health.currentIfPresent(
      registration.manifest.id,
      input.tenantId,
      capabilityId,
    );
    if (!current) {
      await this.emitOps(registration, input, "TECHNICAL_FAILURE", reasonCode, true);
      return;
    }
    if (
      current.operationalState !== "DISABLED"
      && current.state !== "CONTAINED"
      && current.state !== "QUARANTINED"
      && current.state !== "DISABLED"
    ) {
      await this.health.transition({
        ...current,
        moduleId: registration.manifest.id,
        canonicalModuleId: canonicalModuleIdValue,
        capabilityId,
        tenantId: input.tenantId,
        state: "CONTAINED",
        reasonCode,
        initiatedBy: "SYSTEM",
        changedAt: input.occurredAt,
      }, {
        authority: this.containmentAuthority?.({
          tenantId: input.tenantId,
          canonicalModuleId: canonicalModuleIdValue,
          capabilityId,
        }),
      });
    }
    await this.emitOps(registration, input, "TECHNICAL_FAILURE", reasonCode, true);
  }

  private async recordEvidence(
    registration: RegisteredPaymentProvider,
    input: Pick<PaymentAuthorizationInput, "tenantId" | "paymentId" | "checkoutId" | "attemptId" | "sequence" | "provider" | "method" | "occurredAt">,
    evidence: ProviderPaymentEvidence,
    phase: "AUTHORIZE" | "RECONCILE_AUTHORIZATION" | "CAPTURE" | "RECONCILE_CAPTURE",
    previousState: string,
  ) {
    const canonical = createPlatformEvent({
      eventId: `${input.attemptId}:evidence:${phase.toLowerCase()}:${evidence.state.toLowerCase()}`,
      eventType: "commerce.payment.provider_evidence",
      eventVersion: 1,
      occurredAt: input.occurredAt,
      sourceModule: registration.manifest.id,
      scope: tenantScope(input.tenantId),
      resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
      correlationId: input.paymentId,
      severity: evidence.state === "UNKNOWN" || evidence.state === "TECHNICAL_FAILURE" ? "RED_FLAG" : "GENERAL",
      classification: "DOMAIN",
      metadata: {
        provider: input.provider,
        state: evidence.state,
        reconciliation: evidence.reconciliation,
        failureCode: evidence.failureCode,
      },
      provenance: { kind: "PROVIDER", reference: evidence.providerReference },
    });
    try {
      await this.persistence.applyPaymentAttemptEvidence({
        tenantId: input.tenantId,
        provider: input.provider,
        paymentId: input.paymentId,
        attemptId: input.attemptId,
        providerReference: evidence.providerReference,
        state: evidence.state,
        paymentState: paymentState(evidence.state),
        reconciliation: evidence.reconciliation,
        canonicalEvent: persisted(canonical, input.paymentId, input.sequence * 100 + 30, {
          provider: input.provider,
          state: evidence.state,
        }),
      });
    } catch (error) {
      const containmentCapability = phase === "AUTHORIZE"
        ? "commerce.payment-authorization"
        : phase === "CAPTURE"
          ? "commerce.payment-capture"
          : "commerce.payment-reconciliation";
      await this.contain(registration, input, "IMPOSSIBLE_PAYMENT_STATE", containmentCapability);
      throw error;
    }

    if (evidence.state === "REQUIRES_ACTION") {
      await this.emitTelemetry(input, "AUTHENTICATION_STARTED", 31);
    } else if (previousState === "REQUIRES_ACTION" && evidence.state === "AUTHORIZED") {
      await this.emitTelemetry(input, "AUTHENTICATION_COMPLETED", 32);
    } else if (previousState === "REQUIRES_ACTION" && evidence.state === "CANCELLED") {
      await this.emitTelemetry(input, "AUTHENTICATION_INTERRUPTED", 32);
    } else if (evidence.state === "DECLINED") {
      await this.emitTelemetry(input, "ATTEMPT_FAILED", 32, "DECLINED");
    } else if (evidence.state === "TECHNICAL_FAILURE") {
      await this.emitTelemetry(input, "ATTEMPT_FAILED", 32, "TECHNICAL_FAILURE");
    } else if (evidence.state === "UNKNOWN") {
      await this.emitTelemetry(input, "PAYMENT_UNKNOWN", 32);
    } else if (evidence.state === "CAPTURED") {
      await this.emitTelemetry(input, "PAYMENT_COMPLETED", 32, "COMPLETED");
    }
    await this.emitOps(registration, input, evidence.state, evidence.failureCode);
    return evidence;
  }

  private async authorization(
    input: PaymentAuthorizationInput,
    phase: "AUTHORIZE" | "RECONCILE_AUTHORIZATION",
    providerReference?: string,
  ): Promise<ProviderPaymentEvidence> {
    await this.requireAdmission(
      input.tenantId,
      phase === "AUTHORIZE"
        ? "commerce.payment-authorization"
        : "commerce.payment-reconciliation",
    );
    if (phase === "RECONCILE_AUTHORIZATION" && !providerReference) {
      await this.requireAdmission(input.tenantId, "commerce.payment-authorization");
    }
    const capability = phase === "AUTHORIZE"
      ? "commerce.payment-authorization"
      : "commerce.payment-reconciliation";
    const registration = await this.registry.requireAdmitted(input.provider, {
      tenantId: input.tenantId,
      capability,
    });
    if (phase === "RECONCILE_AUTHORIZATION" && !providerReference) {
      await this.registry.requireAdmitted(input.provider, {
        tenantId: input.tenantId,
        capability: "commerce.payment-authorization",
      });
    }
    await this.persistence.createPayment({
      tenantId: input.tenantId,
      id: input.paymentId,
      checkoutId: input.checkoutId,
      orderId: input.orderId,
      state: "PENDING",
    });
    const attemptEvent = createPlatformEvent({
      eventId: `${input.attemptId}:attempt_started`,
      eventType: "commerce.payment.attempt_started",
      eventVersion: 1,
      occurredAt: input.occurredAt,
      sourceModule: "payments",
      scope: tenantScope(input.tenantId),
      resource: { type: "PAYMENT_ATTEMPT", id: input.attemptId },
      correlationId: input.paymentId,
      severity: "GENERAL",
      classification: "DOMAIN",
      metadata: { provider: input.provider, method: input.method, origin: input.origin },
      provenance: { kind: "SYSTEM" },
    });
    const attempt = phase === "RECONCILE_AUTHORIZATION"
      ? await this.persistence.getPaymentAttempt(input.tenantId, input.attemptId)
      : await this.persistence.createPaymentAttempt({
        tenantId: input.tenantId,
        id: input.attemptId,
        paymentId: input.paymentId,
        checkoutId: input.checkoutId,
        orderId: input.orderId,
        sequence: input.sequence,
        provider: input.provider,
        method: input.method,
        origin: input.origin,
        previousAttemptId: input.previousAttemptId,
        state: "ATTEMPTED",
        idempotencyKey: input.idempotencyKey,
        reconciliation: "PENDING",
        event: persisted(attemptEvent, input.paymentId, input.sequence * 100, {
          provider: input.provider,
          method: input.method,
        }),
      });
    if (!attempt || attempt.paymentId !== input.paymentId || attempt.provider !== input.provider) {
      throw new Error("Payment attempt is not available in the requested tenant/provider scope.");
    }
    await this.emitTelemetry(
      input,
      input.origin === "METHOD_SWITCH" ? "METHOD_SWITCHED" : "METHOD_SELECTED",
      10,
      input.origin === "METHOD_SWITCH" ? "SWITCHED" : undefined,
    );
    await this.emitTelemetry(input, "ATTEMPT_STARTED", 20);

    const request: ProviderAuthorizationRequest = Object.freeze({
      tenantId: input.tenantId,
      paymentId: paymentId(input.paymentId),
      paymentAttemptId: paymentAttemptId(input.attemptId),
      checkoutId: checkoutSessionId(input.checkoutId),
      orderId: input.orderId ? (input.orderId as ProviderAuthorizationRequest["orderId"]) : undefined,
      amount: input.amount,
      paymentMethodReference: input.paymentMethodReference,
      idempotencyKey: idempotencyKey(input.idempotencyKey),
    });
    const providerAvailable = Boolean(registration.admission)
      || (await this.health.current(registration.manifest.id, input.tenantId)).state === "ACTIVE";
    const evidence = providerAvailable
      ? phase === "AUTHORIZE"
        ? await registration.adapter.authorize(request)
        : await registration.adapter.reconcileAuthorization({ ...request, providerReference })
      : Object.freeze({
          state: "TECHNICAL_FAILURE" as const,
          reconciliation: "FINAL" as const,
          failureCode: "MODULE_UNAVAILABLE",
        });
    return this.recordEvidence(registration, input, evidence, phase, attempt.state);
  }

  authorize(input: PaymentAuthorizationInput): Promise<ProviderPaymentEvidence> {
    return this.authorization(input, "AUTHORIZE");
  }

  reconcileAuthorization(
    input: PaymentAuthorizationInput,
    providerReference?: string,
  ): Promise<ProviderPaymentEvidence> {
    return this.authorization(input, "RECONCILE_AUTHORIZATION", providerReference);
  }

  private async captureOperation(
    input: PaymentCaptureInput,
    phase: "CAPTURE" | "RECONCILE_CAPTURE",
  ): Promise<ProviderPaymentEvidence> {
    await this.requireAdmission(
      input.tenantId,
      phase === "CAPTURE"
        ? "commerce.payment-capture"
        : "commerce.payment-reconciliation",
    );
    const capability = phase === "CAPTURE"
      ? "commerce.payment-capture"
      : "commerce.payment-reconciliation";
    const registration = await this.registry.requireAdmitted(input.provider, {
      tenantId: input.tenantId,
      capability,
    });
    const attempt = await this.persistence.getPaymentAttempt(input.tenantId, input.attemptId);
    if (!attempt || attempt.paymentId !== input.paymentId || attempt.provider !== input.provider) {
      throw new Error("Payment attempt is not available in the requested tenant/provider scope.");
    }
    const providerAvailable = Boolean(registration.admission)
      || (await this.health.current(registration.manifest.id, input.tenantId)).state === "ACTIVE";
    if (!providerAvailable) {
      return this.recordEvidence(registration, {
        ...input,
        checkoutId: attempt.checkoutId,
        sequence: attempt.sequence,
        method: attempt.method,
      }, Object.freeze({
        state: "TECHNICAL_FAILURE",
        reconciliation: "FINAL",
        failureCode: "MODULE_UNAVAILABLE",
      }), "CAPTURE", attempt.state);
    }
    const request: ProviderCaptureRequest = Object.freeze({
      tenantId: input.tenantId,
      paymentId: paymentId(input.paymentId),
      paymentAttemptId: paymentAttemptId(input.attemptId),
      providerReference: input.providerReference,
      idempotencyKey: idempotencyKey(input.idempotencyKey),
    });
    const evidence = phase === "CAPTURE"
      ? await registration.adapter.capture(request)
      : await registration.adapter.reconcileCapture(request);
    return this.recordEvidence(registration, {
      ...input,
      checkoutId: attempt.checkoutId,
      sequence: attempt.sequence,
      method: attempt.method,
    }, evidence, phase, attempt.state);
  }

  capture(input: PaymentCaptureInput): Promise<ProviderPaymentEvidence> {
    return this.captureOperation(input, "CAPTURE");
  }

  reconcileCapture(input: PaymentCaptureInput): Promise<ProviderPaymentEvidence> {
    return this.captureOperation(input, "RECONCILE_CAPTURE");
  }
}
