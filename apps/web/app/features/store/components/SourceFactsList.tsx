import { DividedList, DividedRow } from '@app/design-system';
import { UNKNOWN_LANGUAGE_TAG } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import type { ReactNode } from 'react';

import { LocalizedContentFlagsGrid } from '@/features/extensions/index.js';
import { extensionPermissionLabel } from '@/features/extensions/extensions-data-copy.js';
import { languageDisplayName } from '@/lib/language-options.js';

import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';

function Row({ term, children }: { readonly term: string; readonly children: ReactNode }) {
  return (
    <DividedRow as="div" layout="stacked">
      <dt className="type-meta text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </DividedRow>
  );
}

function Lines({ values }: { readonly values: readonly string[] }) {
  return (
    <ul>
      {values.map((value) => (
        <li key={value}>{value}</li>
      ))}
    </ul>
  );
}

/** What a reader checks before trusting a source (AGENTS.md "Extension Security Rules"). */
export function SourceFactsList({
  source,
  facts,
  version,
}: {
  readonly source: StoreSource;
  readonly facts: SourceFacts;
  /** The version line, when it is not just the offered one. */
  readonly version?: string;
}) {
  const { t, i18n } = useLingui();
  const none = t({ id: 'store.facts.none', message: 'None' });
  const languages = source.languages
    .filter((tag) => tag !== UNKNOWN_LANGUAGE_TAG)
    .map((tag) => languageDisplayName(tag, i18n.locale));
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="type-label">{t({ id: 'store.facts.content', message: 'Content' })}</h3>
        <LocalizedContentFlagsGrid flags={facts.contentFlags} />
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="type-label">
          {t({ id: 'store.facts.title', message: 'About the source' })}
        </h3>
        <DividedList as="dl" data-testid="source-facts">
          <Row term={t({ id: 'store.facts.address', message: 'Source address' })}>
            <span className="break-all font-mono">{facts.address}</span>
          </Row>
          <Row term={t({ id: 'store.facts.publisher', message: 'Publisher' })}>
            {facts.publisher ?? t({ id: 'store.facts.unsigned', message: 'None · unsigned' })}
          </Row>
          <Row term={t({ id: 'store.facts.version', message: 'Version' })}>
            {version ?? source.version}
          </Row>
          <Row term={t({ id: 'store.facts.languages', message: 'Languages' })}>
            {languages.join(', ') || none}
          </Row>
          <Row term={t({ id: 'store.facts.permissions', message: 'Permissions' })}>
            {facts.permissions.length === 0 ? (
              none
            ) : (
              <Lines values={facts.permissions.map(extensionPermissionLabel)} />
            )}
          </Row>
          <Row term={t({ id: 'store.facts.sites', message: 'Sites it connects to' })}>
            {facts.domains.length === 0 ? (
              none
            ) : (
              <span className="break-all font-mono">
                <Lines values={facts.domains} />
              </span>
            )}
          </Row>
          {facts.checksum === null ? null : (
            <Row term={t({ id: 'store.facts.checksum', message: 'SHA-256 checksum' })}>
              <span className="break-all font-mono">{facts.checksum}</span>
            </Row>
          )}
        </DividedList>
      </section>
    </div>
  );
}
