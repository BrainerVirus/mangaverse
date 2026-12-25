import { DividedList, DividedRow, ListRow } from '@app/design-system';
import type { ProviderUpdateCheck } from '@app/extensions';
import { UNKNOWN_LANGUAGE_TAG } from '@app/shared';
import { useLingui } from '@lingui/react/macro';
import type { ReactNode } from 'react';

import {
  extensionCapabilityLabel,
  extensionPermissionLabel,
} from '@/features/extensions/extensions-data-copy.js';
import { formatters } from '@/i18n/formatters.js';
import { languageDisplayName } from '@/lib/language-options.js';

import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';

function Row({ term, children }: { readonly term: string; readonly children: ReactNode }) {
  return (
    <DividedRow as="div" layout="pair">
      <dt className="text-muted-foreground">{term}</dt>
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

/** Addresses and checksums: they break anywhere and never look like prose. */
function Code({ children }: { readonly children: ReactNode }) {
  return <span className="type-meta break-all font-mono">{children}</span>;
}

type ContentFlag = keyof SourceFacts['contentFlags'];

function useContentNames(): Readonly<Record<ContentFlag, string>> {
  const { t } = useLingui();
  return {
    nsfw: t({ id: 'store.content.adult', message: 'Adult' }),
    suggestive: t({ id: 'store.content.suggestive', message: 'Suggestive' }),
    violence: t({ id: 'store.content.violence', message: 'Violence' }),
  };
}

/** Three equal tiles; a "Yes" stands out by its outline and its word, not by colour alone. */
export function SourceContentFlags({ facts }: { readonly facts: SourceFacts }) {
  const { t } = useLingui();
  const names = useContentNames();
  return (
    <section
      aria-label={t({ id: 'store.facts.content', message: 'Content' })}
      data-testid="source-content"
    >
      <dl className="grid grid-cols-3 gap-1.5">
        {(['nsfw', 'suggestive', 'violence'] as const).map((flag) => {
          const isOn = facts.contentFlags[flag];
          return (
            <ListRow key={flag} tone={isOn ? 'warning' : 'muted'} padding="sm">
              <dt className="type-meta truncate">{names[flag]}</dt>
              <dd className="type-label font-semibold">
                {isOn
                  ? t({ id: 'store.content.yes', message: 'Yes' })
                  : t({ id: 'store.content.no', message: 'No' })}
              </dd>
            </ListRow>
          );
        })}
      </dl>
    </section>
  );
}

function useFactCopy({
  source,
  facts,
}: {
  readonly source: StoreSource;
  readonly facts: SourceFacts;
}) {
  const { t, i18n } = useLingui();
  const none = t({ id: 'store.facts.none', message: 'None' });
  const { publisher } = facts;
  const publisherText = (): string => {
    if (publisher === null) return t({ id: 'store.facts.unsigned', message: 'None · unsigned' });
    return facts.verified
      ? t({ id: 'store.facts.verified', message: `${publisher} · verified signature` })
      : publisher;
  };
  const platforms = facts.platforms?.includes('web')
    ? t({ id: 'store.facts.everywhere', message: 'Web and desktop' })
    : t({ id: 'store.facts.desktop', message: 'Desktop' });
  return {
    none,
    publisher: publisherText(),
    languages:
      source.languages
        .filter((tag) => tag !== UNKNOWN_LANGUAGE_TAG)
        .map((tag) => languageDisplayName(tag, i18n.locale))
        .join(', ') || none,
    capabilities: facts.capabilities.map(extensionCapabilityLabel).join(', ') || none,
    platforms: facts.platforms === null ? null : platforms,
    published:
      facts.publishedAt === null
        ? null
        : formatters(i18n.locale).date.format(new Date(facts.publishedAt)),
  };
}

interface SourceFactsListProps {
  readonly source: StoreSource;
  readonly facts: SourceFacts;
}

/** What a reader checks before trusting a source (AGENTS.md "Extension Security Rules"). */
export function SourceFactsList({
  source,
  facts,
  children,
}: SourceFactsListProps & {
  /** More rows at the end. */
  readonly children?: ReactNode;
}) {
  const { t } = useLingui();
  const copy = useFactCopy({ source, facts });
  return (
    <DividedList as="dl" data-testid="source-facts">
      <Row term={t({ id: 'store.facts.address', message: 'Source address' })}>
        <Code>{facts.address}</Code>
      </Row>
      <Row term={t({ id: 'store.facts.publisher', message: 'Publisher' })}>{copy.publisher}</Row>
      <Row term={t({ id: 'store.facts.version', message: 'Version' })}>{source.version}</Row>
      <Row term={t({ id: 'store.facts.languages', message: 'Languages' })}>{copy.languages}</Row>
      <Row term={t({ id: 'store.facts.permissions', message: 'Permissions' })}>
        {facts.permissions.length === 0 ? (
          copy.none
        ) : (
          <Lines values={facts.permissions.map(extensionPermissionLabel)} />
        )}
      </Row>
      <Row term={t({ id: 'store.facts.sites', message: 'Sites it connects to' })}>
        {facts.domains.length === 0 ? (
          copy.none
        ) : (
          <Code>
            <Lines values={facts.domains} />
          </Code>
        )}
      </Row>
      <Row term={t({ id: 'store.facts.capabilities', message: 'Capabilities' })}>
        {copy.capabilities}
      </Row>
      {facts.checksum === null ? null : (
        <Row term={t({ id: 'store.facts.checksum', message: 'SHA-256 checksum' })}>
          <Code>{facts.checksum}</Code>
        </Row>
      )}
      {children}
    </DividedList>
  );
}

/** What the catalogue adds, for the details. */
export function CatalogueFacts({ source, facts }: SourceFactsListProps) {
  const { t } = useLingui();
  const copy = useFactCopy({ source, facts });
  return (
    <>
      {copy.published === null ? null : (
        <Row term={t({ id: 'store.facts.published', message: 'Published' })}>{copy.published}</Row>
      )}
      {copy.platforms === null ? null : (
        <Row term={t({ id: 'store.facts.worksIn', message: 'Works in' })}>{copy.platforms}</Row>
      )}
    </>
  );
}

/**
 * What an update changes, first, with what it adds marked by a plus. What it asks for as before says
 * so, because only additions need the reader.
 */
export function UpdateFactsList({
  source,
  facts,
  update,
}: SourceFactsListProps & { readonly update: ProviderUpdateCheck }) {
  const { t } = useLingui();
  const copy = useFactCopy({ source, facts });
  const contentNames = useContentNames();
  const nothing = t({
    id: 'store.facts.nothingNew',
    comment: 'In an update review: this row asks for nothing it did not have.',
    message: 'Nothing new',
  });
  const { domains = [], permissions = [], contentFlags = [] } = update.additions ?? {};
  const added = (values: readonly string[]) =>
    values.length === 0 ? nothing : <Lines values={values.map((value) => `+ ${value}`)} />;
  const remote = update.remoteVersion ?? source.version;
  return (
    <DividedList as="dl" data-testid="source-facts">
      <Row term={t({ id: 'store.facts.version', message: 'Version' })}>
        {`${update.currentVersion} → `}
        <strong className="font-semibold">{remote}</strong>
      </Row>
      <Row term={t({ id: 'store.facts.newSites', message: 'New sites' })}>
        {domains.length === 0 ? nothing : <Code>{added(domains)}</Code>}
      </Row>
      {source.releaseNotes === null ? null : (
        <Row term={t({ id: 'store.facts.news', message: 'What is new' })}>
          {source.releaseNotes}
        </Row>
      )}
      <Row term={t({ id: 'store.facts.permissions', message: 'Permissions' })}>
        {added(permissions.map(extensionPermissionLabel))}
      </Row>
      <Row term={t({ id: 'store.facts.content', message: 'Content' })}>
        {added(contentFlags.map((flag) => contentNames[flag]))}
      </Row>
      <Row term={t({ id: 'store.facts.sites', message: 'Sites it connects to' })}>
        <Code>
          <Lines values={facts.domains} />
        </Code>
      </Row>
      <Row term={t({ id: 'store.facts.capabilities', message: 'Capabilities' })}>
        {copy.capabilities}
      </Row>
      <Row term={t({ id: 'store.facts.languages', message: 'Languages' })}>{copy.languages}</Row>
      <Row term={t({ id: 'store.facts.address', message: 'Source address' })}>
        <Code>{facts.address}</Code>
      </Row>
      <Row term={t({ id: 'store.facts.publisher', message: 'Publisher' })}>{copy.publisher}</Row>
      {facts.checksum === null ? null : (
        <Row term={t({ id: 'store.facts.checksum', message: 'SHA-256 checksum' })}>
          <Code>{facts.checksum}</Code>
        </Row>
      )}
    </DividedList>
  );
}
