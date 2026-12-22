import { PageContainer, PageHeader, buttonSizes, buttonVariants, cn } from '@app/design-system';
import { Link } from '@tanstack/react-router';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';

/** The app shell's root stays on `/` once setup is complete. */
export function AppEntryPage() {
  return (
    <LocaleScope>
      <LocalizedAppEntryPage />
    </LocaleScope>
  );
}

function LocalizedAppEntryPage() {
  const { t } = useLingui();
  return (
    <PageContainer variant="read">
      <PageHeader
        title="MangaVerse"
        actions={
          <>
            <Link to="/library" className={cn(buttonVariants.default, buttonSizes.lg)}>
              {t({ id: 'entry.library', message: `Open your library` })}
            </Link>
            <Link to="/discover" className={cn(buttonVariants.outline, buttonSizes.lg)}>
              {t({ id: 'entry.discover', message: `Browse Discover` })}
            </Link>
          </>
        }
      />
    </PageContainer>
  );
}
