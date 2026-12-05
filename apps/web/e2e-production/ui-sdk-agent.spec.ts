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

test('Given reader settings, When an agent toggles Page number, Then it persists', async ({
  page,
  quickOnboarding,
}) => {
  await page.addInitScript(() => {
    globalThis.mangaverseE2E = true;
  });

  await page.goto('/settings/reader');
  const pageNumber = page.getByRole('switch', { name: 'Page number' });
  await expect(pageNumber).toBeVisible({ timeout: 30_000 });
  await expect(pageNumber).toHaveAttribute('aria-checked', 'true');

  const snapshot = await page.evaluate(() => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.snapshot();
  });
  expect(JSON.stringify(snapshot)).toContain('Page number');

  const result = await page.evaluate(async () => {
    const agent = globalThis.mangaverseAgent;
    if (agent === undefined) throw new Error('UI SDK agent bridge is not available');
    return agent.act({ steps: [{ ref: 'Page number', action: 'setChecked', args: [false] }] });
  });
  expect(result.ok).toBe(true);
  await expect(pageNumber).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Page number' })).toHaveAttribute(
    'aria-checked',
    'false',
    { timeout: 30_000 },
  );
});
