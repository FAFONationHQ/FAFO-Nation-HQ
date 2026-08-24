import {
  defineModuleManifest,
  type ModuleHealthSnapshot,
} from "../../foundation/modules.ts";

export const STRIPE_MODULE_ID = "stripe-payments" as const;

export const stripeModuleManifest = defineModuleManifest({
  schemaVersion: 1,
  id: STRIPE_MODULE_ID,
  version: "1.0.0",
  lifecycle: "EXPERIMENTAL",
  scope: "TENANT",
  owner: {
    organization: "NRDC",
    package: "@nrdc/stripe-payments",
    source: "lib/integrations/stripe",
  },
  justificationRef: "owner-order://commerce-v1e/stripe-sandbox-foundation",
  capabilities: [
    "commerce.payment-authorization",
    "commerce.payment-capture",
    "commerce.payment-reconciliation",
    "commerce.provider-event-ingestion",
  ],
  dependencies: { required: ["payments"], optional: ["commerce-checkout", "commerce-orders"] },
  compatibility: { platform: ">=1.0.0", modules: { payments: ">=1.0.0" } },
  requirements: {
    infrastructure: ["stripe-test-api", "postgresql"],
    configuration: ["stripe-mode", "stripe-secret-reference", "stripe-webhook-secret-reference"],
    migrations: ["commerce-v1e-stripe-foundation"],
  },
  deployment: { migrationIds: ["20260823120000_commerce_v1e_stripe_foundation"] },
  securityCharacteristics: ["test-mode-only", "signed-webhooks", "server-side-secrets"],
});

export function stripeModuleAcceptsEconomicWork(health: ModuleHealthSnapshot): boolean {
  return health.moduleId === STRIPE_MODULE_ID && health.state === "ACTIVE";
}
