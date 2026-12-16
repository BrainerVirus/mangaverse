import { defineConfig } from '@lingui/cli';
import { formatter } from '@lingui/format-po';

export default defineConfig({
  sourceLocale: 'en',
  locales: ['en', 'es', 'en-XA'],
  pseudoLocale: { locale: 'en-XA', prepend: '⟦', append: '⟧', extend: 0.4, extendCharacter: '~' },
  fallbackLocales: { default: 'en' },
  orderBy: 'messageId',
  format: formatter({ lineNumbers: false }),
  catalogs: [{ path: '<rootDir>/locales/{locale}/messages', include: ['app'] }],
});
