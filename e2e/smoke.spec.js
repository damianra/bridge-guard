import { test, expect } from '@playwright/test';

// Smoke E2E: login → prompt → semáforo + rendered response.
// Asserts the full path works in a real browser, that the response is
// non-empty, and that no markdown literals leak into the UI (T55).

test('login → generic prompt → semáforo + clean response', async ({ page }) => {
  await page.goto('/');

  // Login (demo GERENTE from the ci/seed usuarios table)
  await page.locator('input[type="email"]').fill('carlos.martinez@mercadorai.com');
  await page.locator('input[type="password"]').fill('demo-gerente-2026');
  await page.locator('button[type="submit"]').click();

  // Analyzer UI loads
  await expect(page.getByTestId('prompt-input')).toBeVisible({ timeout: 15_000 });

  // Generic knowledge prompt → VERDE → cloud (simulated in e2e env)
  await page.getByTestId('prompt-input').fill('what is a Huber regression?');
  await page.getByTestId('send-button').click();

  // Decision UI + response rendered (semaforo also appears per history
  // entry — scope to the result card)
  const result = page.getByTestId('result');
  await expect(result.getByTestId('semaforo')).toBeVisible({ timeout: 90_000 });
  const response = result.getByTestId('response');
  await expect(response).toBeVisible();
  const text = await response.innerText();
  expect(text.trim().length).toBeGreaterThan(0);

  // The gateway's catch-all returns a friendly fallback payload that
  // still renders a semáforo — assert the real pipeline ran.
  await expect(result.getByTestId('fallback-badge')).toHaveCount(0);

  // No markdown literals in the rendered answer
  expect(text).not.toMatch(/\*\*|__|#{1,6}\s|`/);
});
