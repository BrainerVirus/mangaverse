import { createLazyFileRoute } from '@tanstack/react-router';
import { StoreLink } from '@/features/store/index.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export const Route = createLazyFileRoute('/providers/add')({ component: AddProvider });

function AddProvider() {
  const { recipe } = Route.useSearch();
  return (
    <LocaleScope>
      <StoreLink recipeUrl={recipe} />
    </LocaleScope>
  );
}
