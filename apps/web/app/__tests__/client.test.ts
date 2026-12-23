import { getAppChannel } from '@app/extensions/core/host-version';
import { expect, it, vi } from 'vitest';

vi.mock('../lib/ui-agent.js', () => ({}));
vi.mock('../lib/app-channel.js', () => ({
  currentAppChannel: () => 'nightly',
  currentAppVersion: () => '1.2.3',
}));
vi.mock('../lib/install-guidance.js', () => ({ startInstallGuidance: vi.fn<() => void>() }));
vi.mock('../lib/local-data-probe.js', () => ({ localDataProbe: async () => undefined }));
vi.mock('../lib/service-worker.js', () => ({ registerServiceWorker: vi.fn<() => void>() }));
vi.mock('react-dom/client', () => ({ hydrateRoot: vi.fn<() => void>() }));
vi.mock('@tanstack/react-start/client', () => ({ StartClient: () => null }));

it("reads the source catalogue of the build's own channel from the start", async () => {
  expect(getAppChannel()).toBe('stable');
  await import('../client.js');
  expect(getAppChannel()).toBe('nightly');
});
