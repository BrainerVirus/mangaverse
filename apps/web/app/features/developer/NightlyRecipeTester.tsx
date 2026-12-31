import type { FormEvent, RefObject } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Input,
  Label,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  useStateReducer,
} from '@app/design-system';
import type { RecipeInstallReview } from '@app/extensions';
import type { RecipeOperationName } from '@app/extensions-sdk';
import { plural } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useMutation } from '@tanstack/react-query';
import { CircleCheck, TriangleAlert } from '@app/design-system/icons';

import { Select } from '@/components/LocalizedChrome.js';
import { actionFailureMessage } from '@/lib/app-feedback.js';
import { setRequestRecording } from '@/lib/recipe-request-log.js';

import {
  declaredRecipeOperations,
  defaultRecipeTestOperation,
  NIGHTLY_TEST_DEFAULT_QUERY,
  recipeOperationDeclaresParam,
  runNightlyGatewayRecipeTest,
  type NightlyRecipeTestOutcome,
} from './nightly-recipe-test.js';

interface TestFormState {
  readonly operation: RecipeOperationName | null;
  readonly query: string;
  readonly mangaId: string;
  readonly chapterId: string;
}

const INITIAL_FORM_STATE: TestFormState = {
  operation: null,
  query: NIGHTLY_TEST_DEFAULT_QUERY,
  mangaId: '',
  chapterId: '',
};

interface TestParamsFieldsProps {
  readonly operation: RecipeOperationName;
  readonly needsMangaId: boolean;
  readonly query: string;
  readonly mangaId: string;
  readonly chapterId: string;
  readonly disabled: boolean;
  readonly onUpdate: (patch: Partial<TestFormState>) => void;
}

function TestParamsFields({
  operation,
  needsMangaId,
  query,
  mangaId,
  chapterId,
  disabled,
  onUpdate,
}: TestParamsFieldsProps) {
  const { t } = useLingui();
  return (
    <>
      {operation === 'search' ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="developer-recipe-test-query">
            {t({ id: 'developer.recipe.test.query', message: 'Search query' })}
          </Label>
          <Input
            id="developer-recipe-test-query"
            value={query}
            disabled={disabled}
            placeholder={NIGHTLY_TEST_DEFAULT_QUERY}
            onChange={(event) => onUpdate({ query: event.target.value })}
          />
        </div>
      ) : null}
      {needsMangaId ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="developer-recipe-test-manga-id">
            {t({ id: 'developer.recipe.test.mangaId', message: 'Manga ID' })}
          </Label>
          <Input
            id="developer-recipe-test-manga-id"
            value={mangaId}
            disabled={disabled}
            placeholder={t({
              id: 'developer.recipe.test.mangaIdPlaceholder',
              message: 'Enter a manga ID from this source',
            })}
            onChange={(event) => onUpdate({ mangaId: event.target.value })}
          />
        </div>
      ) : null}
      {operation === 'pages' ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="developer-recipe-test-chapter-id">
            {t({ id: 'developer.recipe.test.chapterId', message: 'Chapter ID' })}
          </Label>
          <Input
            id="developer-recipe-test-chapter-id"
            value={chapterId}
            disabled={disabled}
            placeholder={t({
              id: 'developer.recipe.test.chapterIdPlaceholder',
              message: 'Enter a chapter ID from this source',
            })}
            onChange={(event) => onUpdate({ chapterId: event.target.value })}
          />
        </div>
      ) : null}
    </>
  );
}

function TestOutcomeAlert({
  outcome,
  errorMessage,
}: {
  readonly outcome: NightlyRecipeTestOutcome | undefined;
  readonly errorMessage: string | null;
}) {
  const { t } = useLingui();
  const requestsNote = t({
    id: 'developer.recipe.test.requestsNote',
    message: 'Full redacted details are in Requests below.',
  });
  if (outcome !== undefined) {
    return (
      <Alert>
        <CircleCheck aria-hidden="true" />
        <AlertTitle>
          {t({
            id: 'developer.recipe.test.succeeded',
            message: plural(outcome.count, {
              one: 'Returned # item',
              other: 'Returned # items',
            }),
          })}
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-1">
          {outcome.previews.length > 0 ? <span>{outcome.previews.join(' · ')}</span> : null}
          <span>{requestsNote}</span>
        </AlertDescription>
      </Alert>
    );
  }
  if (errorMessage !== null) {
    return (
      <Alert variant="destructive" role="alert">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>
          {t({ id: 'developer.recipe.test.failed', message: 'Live test failed' })}
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-1">
          <span>{errorMessage}</span>
          <span>{requestsNote}</span>
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

/**
 * Live nightly-web gateway test form for a validated local recipe. Mount keyed by
 * the selected recipe revision so choosing a new file resets state and cancels cleanly.
 */
export function NightlyRecipeTester({
  review,
  controllerRef,
}: {
  readonly review: RecipeInstallReview;
  readonly controllerRef: RefObject<AbortController | null>;
}) {
  const { t } = useLingui();
  const [state, update] = useStateReducer(
    (previous: TestFormState, patch: Partial<TestFormState>) => ({ ...previous, ...patch }),
    INITIAL_FORM_STATE,
  );
  const cancelLiveTest = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  };

  // react-doctor-disable-next-line react-doctor/query-mutation-missing-invalidation -- ruling: web-mutation-no-cache-write: runs an ephemeral live test through the nightly gateway and logs into the in-memory developer request log without mutating persisted query caches.
  const liveTest = useMutation({
    mutationFn: async (input: {
      readonly operation: RecipeOperationName;
      readonly signal: AbortSignal;
    }): Promise<NightlyRecipeTestOutcome> => {
      const result = await runNightlyGatewayRecipeTest({
        review,
        operation: input.operation,
        query: state.query,
        mangaId: state.mangaId,
        chapterId: state.chapterId,
        signal: input.signal,
      });
      if (!result.ok) throw result.error;
      return result.value;
    },
  });

  const availableOperations = declaredRecipeOperations(review);
  const selectedOperation =
    state.operation !== null && availableOperations.includes(state.operation)
      ? state.operation
      : defaultRecipeTestOperation(availableOperations);
  if (selectedOperation === null) return null;

  const needsMangaId =
    selectedOperation === 'detail' ||
    selectedOperation === 'chapters' ||
    (selectedOperation === 'pages' &&
      recipeOperationDeclaresParam(review.recipe, 'pages', 'mangaId'));

  const operationLabel = t({ id: 'developer.recipe.test.operation', message: 'Operation' });
  const operationLabels: Readonly<Record<RecipeOperationName, string>> = {
    search: t({ id: 'developer.recipe.test.op.search', message: 'Search' }),
    browseLatest: t({ id: 'developer.recipe.test.op.browseLatest', message: 'Browse latest' }),
    browsePopular: t({ id: 'developer.recipe.test.op.browsePopular', message: 'Browse popular' }),
    browseTrending: t({ id: 'discover.section.trending', message: 'Trending this month' }),
    browseRecent: t({ id: 'discover.section.recent', message: 'Recently added' }),
    browseTopRated: t({ id: 'discover.section.topRated', message: 'Top rated' }),
    browseFinished: t({ id: 'discover.section.finished', message: 'Finished: read in one go' }),
    browseGenre: t({ id: 'discover.phone.genres', message: 'Browse by genre' }),
    detail: t({ id: 'developer.recipe.test.op.detail', message: 'Details' }),
    chapters: t({ id: 'developer.recipe.test.op.chapters', message: 'Chapters' }),
    pages: t({ id: 'developer.recipe.test.op.pages', message: 'Pages' }),
  };

  const errorMessage =
    liveTest.error !== null
      ? actionFailureMessage(
          liveTest.error,
          t({
            id: 'developer.recipe.test.fallbackError',
            message: 'The live gateway test failed.',
          }),
        )
      : null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (liveTest.isPending) return;
    setRequestRecording(true);
    cancelLiveTest();
    const controller = new AbortController();
    controllerRef.current = controller;
    liveTest.mutate(
      { operation: selectedOperation, signal: controller.signal },
      {
        onSettled: () => {
          if (controllerRef.current === controller) controllerRef.current = null;
        },
      },
    );
  };

  return (
    <>
      <Separator />
      <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
        <h3 className="type-heading">
          {t({ id: 'developer.recipe.test.title', message: 'Test through nightly gateway' })}
        </h3>
        <div className="flex flex-col gap-2">
          <Label htmlFor="developer-recipe-test-operation">{operationLabel}</Label>
          <Select
            value={selectedOperation}
            disabled={liveTest.isPending}
            onValueChange={(next) => {
              const matched = availableOperations.find((op) => op === next) ?? null;
              cancelLiveTest();
              liveTest.reset();
              update({ operation: matched });
            }}
          >
            <SelectTrigger id="developer-recipe-test-operation" aria-label={operationLabel}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {availableOperations.map((operation) => (
                  <SelectItem key={operation} value={operation}>
                    {operationLabels[operation]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <TestParamsFields
          operation={selectedOperation}
          needsMangaId={needsMangaId}
          query={state.query}
          mangaId={state.mangaId}
          chapterId={state.chapterId}
          disabled={liveTest.isPending}
          onUpdate={update}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="outline" disabled={liveTest.isPending}>
            {liveTest.isPending
              ? t({ id: 'developer.recipe.test.running', message: 'Running live test…' })
              : t({ id: 'developer.recipe.test.run', message: 'Run live test' })}
          </Button>
          {liveTest.isPending ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                cancelLiveTest();
                liveTest.reset();
              }}
            >
              {t({ id: 'developer.recipe.test.cancel', message: 'Cancel' })}
            </Button>
          ) : null}
        </div>
        <TestOutcomeAlert outcome={liveTest.data} errorMessage={errorMessage} />
      </form>
    </>
  );
}
