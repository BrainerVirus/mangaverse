import { PageContainer, PageHeader, buttonSizes, buttonVariants, cn } from '@app/design-system';
import { Link } from '@tanstack/react-router';

/** The app shell's root stays on `/` once setup is complete. */
export function AppEntryPage() {
  return (
    <PageContainer variant="read">
      <PageHeader
        title="MangaVerse"
        actions={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/library" className={cn(buttonVariants.default, buttonSizes.lg)}>
              Open your library
            </Link>
            <Link to="/discover" className={cn(buttonVariants.outline, buttonSizes.lg)}>
              Browse Discover
            </Link>
          </div>
        }
      />
    </PageContainer>
  );
}
