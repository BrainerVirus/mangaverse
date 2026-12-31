import { useLingui } from '@lingui/react/macro';
import { Trash2 } from '@app/design-system/icons';
import {
  Button,
  Chip,
  ChipGroup,
  DividedRow,
  Input,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@app/design-system';
import { Select } from '@/components/LocalizedChrome';
import {
  LIBRARY_SHELF_UNREAD_MAX,
  humanizeProviderId,
  type LibraryCategory,
  type LibraryShelfRuleField,
  type LibraryStatus,
  type ProviderId,
} from '@app/shared';
import type { DraftRule } from './shelf-editor-draft.js';
import { defaultRuleFor } from './shelf-editor-draft.js';
import { LIBRARY_STATUS_ENTRIES } from '../status-labels.js';

export interface ShelfRuleRowProps {
  readonly rule: DraftRule;
  readonly index: number;
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
  readonly error: string | undefined;
  readonly onChange: (rule: DraftRule) => void;
  readonly onRemove: () => void;
}

export function ShelfRuleRow({
  rule,
  index,
  categories,
  providers,
  error,
  onChange,
  onRemove,
}: ShelfRuleRowProps) {
  const { t } = useLingui();
  const ruleNumber = index + 1;
  const fieldOptions: readonly { value: LibraryShelfRuleField; label: string }[] = [
    { value: 'query', label: t({ id: 'library.shelves.field.query', message: 'Title text' }) },
    { value: 'category', label: t({ id: 'library.shelves.field.category', message: 'Category' }) },
    { value: 'status', label: t({ id: 'library.shelves.field.status', message: 'Status' }) },
    { value: 'favorite', label: t({ id: 'library.shelves.field.favorite', message: 'Favorite' }) },
    { value: 'provider', label: t({ id: 'library.shelves.field.provider', message: 'Shop' }) },
    {
      value: 'unreadCount',
      label: t({ id: 'library.shelves.field.unreadCount', message: 'Unread chapters' }),
    },
    {
      value: 'progress',
      label: t({ id: 'library.shelves.field.progress', message: 'Reading progress' }),
    },
  ];
  const inLabel = t({ id: 'library.shelves.op.in', message: 'Is any of' });
  const notInLabel = t({ id: 'library.shelves.op.notIn', message: 'Is none of' });
  const gteLabel = t({ id: 'library.shelves.op.gte', message: 'At least' });
  const lteLabel = t({ id: 'library.shelves.op.lte', message: 'At most' });
  const operatorValue = rule.field === 'query' || rule.field === 'favorite' ? '' : rule.op;
  const showsOperator =
    rule.field === 'category' ||
    rule.field === 'status' ||
    rule.field === 'provider' ||
    rule.field === 'unreadCount' ||
    rule.field === 'progress';

  return (
    <DividedRow layout="stacked">
      <div className="flex flex-wrap items-start gap-2">
        <Select
          value={rule.field}
          onValueChange={(next) => onChange(defaultRuleFor(next as LibraryShelfRuleField))}
        >
          <SelectTrigger
            className="w-full sm:w-44"
            aria-label={t({
              id: 'library.shelves.ruleFieldAria',
              comment: 'Rule number follows.',
              message: `Rule ${ruleNumber} field`,
            })}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {fieldOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {showsOperator ? (
          <Select
            value={operatorValue}
            onValueChange={(next) => onChange({ ...rule, op: next } as DraftRule)}
          >
            <SelectTrigger
              className="w-full sm:w-36"
              aria-label={t({
                id: 'library.shelves.ruleOperatorAria',
                comment: 'Rule number follows.',
                message: `Rule ${ruleNumber} operator`,
              })}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {(rule.field === 'unreadCount' || rule.field === 'progress'
                  ? [
                      { value: 'gte', label: gteLabel },
                      { value: 'lte', label: lteLabel },
                    ]
                  : [
                      { value: 'in', label: inLabel },
                      { value: 'not_in', label: notInLabel },
                    ]
                ).map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <RuleValueControl
            rule={rule}
            ruleNumber={ruleNumber}
            categories={categories}
            providers={providers}
            onChange={onChange}
          />
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-label={t({
            id: 'library.shelves.removeRuleAria',
            comment: 'Rule number follows.',
            message: `Remove rule ${ruleNumber}`,
          })}
          onClick={onRemove}
        >
          <Trash2 aria-hidden className="size-4" />
        </Button>
      </div>
      {error === undefined ? null : (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </DividedRow>
  );
}

interface RuleValueControlProps {
  readonly rule: DraftRule;
  readonly ruleNumber: number;
  readonly categories: readonly LibraryCategory[];
  readonly providers: readonly ProviderId[];
  readonly onChange: (rule: DraftRule) => void;
}

function RuleValueControl({
  rule,
  ruleNumber,
  categories,
  providers,
  onChange,
}: RuleValueControlProps) {
  const { t, i18n } = useLingui();
  if (rule.field === 'query') {
    return (
      <Input
        value={rule.value}
        placeholder={t({
          id: 'library.shelves.queryPlaceholder',
          message: 'Title text to match',
        })}
        aria-label={t({
          id: 'library.shelves.ruleValueAria',
          comment: 'Rule number follows.',
          message: `Rule ${ruleNumber} value`,
        })}
        onChange={(event) => onChange({ ...rule, value: event.target.value })}
      />
    );
  }
  if (rule.field === 'favorite') {
    return (
      <Select
        value={rule.value ? 'true' : 'false'}
        onValueChange={(next) => onChange({ ...rule, value: next === 'true' })}
      >
        <SelectTrigger
          className="w-full sm:w-44"
          aria-label={t({
            id: 'library.shelves.ruleValueAria',
            comment: 'Rule number follows.',
            message: `Rule ${ruleNumber} value`,
          })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="true">
              {t({ id: 'library.shelves.favoriteTrue', message: 'Favorited' })}
            </SelectItem>
            <SelectItem value="false">
              {t({ id: 'library.shelves.favoriteFalse', message: 'Not favorited' })}
            </SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    );
  }
  if (rule.field === 'category') {
    return categories.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        {t({ id: 'library.shelves.noCategories', message: 'No library categories yet.' })}
      </p>
    ) : (
      <ChipGroup
        label={t({
          id: 'library.shelves.ruleValuesAria',
          comment: 'Rule number follows.',
          message: `Rule ${ruleNumber} values`,
        })}
        selection="multiple"
        layout="wrap"
        value={rule.values}
        onValueChange={(values) => onChange({ ...rule, values })}
      >
        {[...categories]
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((category) => (
            <Chip key={category.id} value={category.id}>
              {category.name}
            </Chip>
          ))}
      </ChipGroup>
    );
  }
  if (rule.field === 'status') {
    return (
      <ChipGroup
        label={t({
          id: 'library.shelves.ruleValuesAria',
          comment: 'Rule number follows.',
          message: `Rule ${ruleNumber} values`,
        })}
        selection="multiple"
        layout="wrap"
        value={rule.values}
        onValueChange={(values) => onChange({ ...rule, values: values as LibraryStatus[] })}
      >
        {LIBRARY_STATUS_ENTRIES.map((entry) => (
          <Chip key={entry.value} value={entry.value}>
            {i18n._(entry.label)}
          </Chip>
        ))}
      </ChipGroup>
    );
  }
  if (rule.field === 'provider') {
    return providers.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        {t({ id: 'library.shelves.noProviders', message: 'No shops in your library yet.' })}
      </p>
    ) : (
      <ChipGroup
        label={t({
          id: 'library.shelves.ruleValuesAria',
          comment: 'Rule number follows.',
          message: `Rule ${ruleNumber} values`,
        })}
        selection="multiple"
        layout="wrap"
        value={rule.values}
        onValueChange={(values) => onChange({ ...rule, values })}
      >
        {[...providers]
          .sort((left, right) => humanizeProviderId(left).localeCompare(humanizeProviderId(right)))
          .map((provider) => (
            <Chip key={provider} value={provider}>
              {humanizeProviderId(provider)}
            </Chip>
          ))}
      </ChipGroup>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Input
        type="number"
        min={0}
        max={rule.field === 'progress' ? 100 : LIBRARY_SHELF_UNREAD_MAX}
        step={1}
        value={rule.value}
        className="w-28"
        aria-label={t({
          id: 'library.shelves.ruleValueAria',
          comment: 'Rule number follows.',
          message: `Rule ${ruleNumber} value`,
        })}
        onChange={(event) => onChange({ ...rule, value: event.target.value })}
      />
      <span className="text-sm text-muted-foreground">
        {rule.field === 'progress'
          ? t({ id: 'library.shelves.unitPercent', message: '%' })
          : t({ id: 'library.shelves.unitChapters', message: 'chapters' })}
      </span>
    </div>
  );
}
