import { expect } from '@playwright/test';
import { test } from './helpers.js';

interface AgentBridge {
  snapshot: () => unknown;
  act: (input: {
    steps: { ref: string; action: string; args?: unknown[] }[];
  }) => Promise<{ ok: boolean }>;
}

declare global {
  var mangaverseE2E: boolean | undefined;
  var mangaverseAgent: AgentBridge | undefined;
}

test('Given reader settings, When an agent toggles Show page number, Then it persists', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/settings/reader');
  const pageNumber = page.getByRole('switch', { name: 'Show page number' });
  await expect(pageNumber).toBeVisible({ timeout: 30_000 });
  await expect(pageNumber).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent !== undefined)).toBe(true);

  const snapshot = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.snapshot();
  });
  expect(JSON.stringify(snapshot)).toContain('Show page number');

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Show page number', action: 'setChecked', args: [false] }] });
  });
  expect(result.ok).toBe(true);
  await expect(pageNumber).toHaveAttribute('aria-checked', 'false');

  // Default deny: a control marked for a person cannot be changed by the bridge.
  await pageNumber.evaluate((element) => {
    element.setAttribute('data-agent-confirm', 'Changes the page-number visibility');
  });
  const denied = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Show page number', action: 'setChecked', args: [true] }] });
  });
  expect(denied.ok).toBe(false);
  await expect(pageNumber).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Show page number' })).toHaveAttribute(
    'aria-checked',
    'false',
    { timeout: 30_000 },
  );
});

test('Given production without the E2E flag, When the app loads, Then no agent bridge is exposed', async ({
  page,
  quickOnboarding,
}) => {
  await page.goto('/settings/reader');
  await expect(page.getByRole('switch', { name: 'Show page number' })).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => page.evaluate(() => globalThis.mangaverseAgent === undefined)).toBe(true);
});
