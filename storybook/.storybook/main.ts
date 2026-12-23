import { fileURLToPath } from 'node:url';
import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  stories: [
    '../../packages/design-system/stories/**/*.stories.@(ts|tsx)',
    '../../apps/web/app/**/*.stories.tsx',
  ],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y', '@storybook/addon-vitest'],
  framework: {
    name: '@storybook/react-vite',
    options: {
      builder: {
        viteConfigPath: fileURLToPath(new URL('../vite.config.mts', import.meta.url)),
      },
    },
  },
  // TypeScript 7.0 ships no compiler API, which the docgen server needs, and 7.1 is not stable
  // yet. Builder docgen with Babel-based react-docgen needs no TypeScript API (ledger ruling).
  features: { docgenServer: false },
  typescript: { reactDocgen: 'react-docgen' },
  core: { disableTelemetry: true },
};

export default config;
