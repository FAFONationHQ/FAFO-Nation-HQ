import assert from "node:assert/strict";
import { test } from "vitest";
import { buildHasUploadConsent, galleryAssetCanBeApplied, galleryAssetCanInspire } from "../../lib/store/build.ts";
import { getProduct, productCapability } from "../../lib/catalog/index.ts";
import { createEditorBuild } from "../../lib/domain/editor.ts";

const guestBuild = (consentAcknowledged) => ({
  canonicalBuild: createEditorBuild({
    buildId: "guest-build",
    tenantId: "tenant-1",
    owner: { kind: "GUEST", guestId: "guest-1" },
    createdAt: "2026-09-07T01:00:00.000Z",
    state: {
      product: {
        catalogProductId: "product-a",
        productionConfigurationId: "custom-build",
        productionMethodId: "unassigned",
      },
      elements: [],
    },
  }),
  upload: { status: "PENDING_INFRASTRUCTURE", consentAcknowledged },
});

test("gallery asset rights keep reusable selection distinct from inspiration", () => {
  const reusable = { id: "asset-1", title: "FAFO mark", rights: "REUSABLE_FAFO_ASSET", compatibleProductSlugs: ["product-a"], tags: [] };
  const previousWork = { ...reusable, id: "asset-2", rights: "PREVIOUS_CUSTOM_WORK" };
  assert.equal(galleryAssetCanBeApplied(reusable, "product-a"), true);
  assert.equal(galleryAssetCanBeApplied(reusable, "product-b"), false);
  assert.equal(galleryAssetCanBeApplied(previousWork, "product-a"), false);
  assert.equal(galleryAssetCanInspire(previousWork), true);
});

test("custom upload contracts require the customer's rights acknowledgement", () => {
  assert.equal(buildHasUploadConsent(guestBuild(true)), true);
  assert.equal(buildHasUploadConsent(guestBuild(false)), false);
});

test("only explicitly configured products expose Custom Build", () => {
  const apparel = getProduct("becca-got-your-6");
  const drinkware = getProduct("dont-be-the-cattle-mug");
  assert.equal(productCapability(apparel, "CUSTOM_BUILD")?.available, true);
  assert.equal(productCapability(drinkware, "CUSTOM_BUILD")?.available, false);
  assert.equal(productCapability(apparel, "PERSONALIZATION")?.status, "REVIEW_REQUIRED");
});
