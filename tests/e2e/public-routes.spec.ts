import { expect, test } from "@playwright/test";

import { PUBLIC_ROUTES } from "../../lib/navigation/public-routes";

for (const { path } of PUBLIC_ROUTES) {
  test(`${path} renders a usable public page`, async ({ page }) => {
    const response = await page.goto(path, { waitUntil: "domcontentloaded" });

    expect(response?.status(), `${path} should return a successful response`).toBe(200);
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page).toHaveTitle(/FAFO/i);

    const overflowsViewport = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflowsViewport, `${path} should not overflow horizontally`).toBe(false);
  });
}

test("primary navigation reaches the truthful join experience", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Enter FAFO Nation" }).click();
  await expect(page.locator(".loading-screen")).toBeHidden({ timeout: 7_000 });
  const joinLink = page.getByRole("link", { name: /join/i }).first();
  await expect(joinLink).toBeVisible();
  await joinLink.click();
  await expect(page).toHaveURL(/\/join$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("homepage entry remains visible until the visitor explicitly enters", async ({ page }) => {
  await page.goto("/");
  const entry = page.getByRole("button", { name: "Enter FAFO Nation" });

  await expect(entry).toBeVisible();
  await page.waitForTimeout(1_750);
  await expect(entry).toBeVisible();

  await entry.click();
  await expect(page.locator(".loading-screen")).toBeHidden({ timeout: 7_000 });
});
