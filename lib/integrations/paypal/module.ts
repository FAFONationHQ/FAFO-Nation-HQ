import {
  defineModuleManifest,
  type ModuleHealthSnapshot,
} from "../../foundation/modules.ts";

export const PAYPAL_MODULE_ID = "paypal-payments" as const;

export const paypalModuleManifest = defineModuleManifest({
  schemaVersion: 1,
  id: PAYPAL_MODULE_ID,
  version: "1.0.0",
  lifecycle: "EXPERIMENTAL",
  scope: "TENANT",
  owner: {
    organization: "NRDC",
    package: "@nrdc/paypal-payments",
    source: "lib/integrations/paypal",
  },
  justificationRef: "owner-order://commerce-v1f/paypal-sandbox-foundation",
  capabilities: [
    "commerce.payment-authorization",
    "commerce.payment-capture",
    "commerce.payment-reconciliation",
    "commerce.provider-event-ingestion",
  ],
  dependencies: { required: ["payments"], optional: ["commerce-checkout", "commerce-orders"] },
  compatibility: { platform: ">=1.0.0", modules: { payments: ">=1.0.0" } },
  requirements: {
    infrastructure: ["paypal-sandbox-api", "postgresql"],
    configuration: [
      "paypal-mode",
      "paypal-client-id-reference",
      "paypal-client-secret-reference",
      "paypal-webhook-id",
    ],
    migrations: [],
  },
  deployment: { migrationIds: [] },
  securityCharacteristics: [
    "sandbox-only",
    "verified-webhooks",
    "server-side-secrets",
    "provider-postback-verification",
  ],
});

export function paypalModuleAcceptsEconomicWork(health: ModuleHealthSnapshot): boolean {
  return health.moduleId === PAYPAL_MODULE_ID && health.state === "ACTIVE";
}
