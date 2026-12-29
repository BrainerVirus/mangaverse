import * as React from 'react';
import {
  TokenInput as UiSdkTokenInput,
  TokenInputEditor,
  TokenInputToken,
  TokenInputTokenRemove,
  type Token,
  type TokenInputValue,
  type TokenInputValueChangeDetails,
} from '@ui-sdk/react/token-input';
import { X } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';

interface TokenInputProps {
  /** The committed tokens, in order. */
  value: readonly string[];
  /** Runs when a commit adds tokens or a token is removed, with the whole list. */
  onValueChange: (next: readonly string[]) => void;
  /**
   * Turns a typed fragment into its token, or `null` to reject it. Defaults to the
   * trimmed fragment. Rejected fragments are dropped and announced.
   */
  normalize?: (fragment: string) => string | null;
  /** Where typed or pasted text splits into tokens. Defaults to commas and whitespace. */
  separator?: RegExp;
  /** What the announcement says about rejected fragments. */
  describeRejected?: (fragments: readonly string[]) => string;
  /** A token's remove button tooltip; `Remove <label>` by default. */
  removeLabel?: (label: string) => string;
  /** Runs after a commit on blur or Enter, whether or not the list changed. */
  onCommit?: () => void;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}

const DEFAULT_SEPARATOR = /[\s,]+/;
const TOKEN_TYPE = 'token';

function trimmed(fragment: string): string | null {
  const next = fragment.trim();
  return next === '' ? null : next;
}

function defaultDescribeRejected(fragments: readonly string[]): string {
  return `Not added: ${fragments.join(', ')}`;
}

function defaultRemoveLabel(label: string): string {
  return `Remove ${label}`;
}

function toToken(value: string): Token {
  return { id: `${TOKEN_TYPE}:${value}`, type: TOKEN_TYPE, value, label: value };
}

interface Draft {
  /** The editor's content as last processed: chips and any text between or after them. */
  readonly segments: TokenInputValue;
  /** Fragments the last commit turned away, for the announcement. */
  readonly rejected: readonly string[];
}

const EMPTY_DRAFT: Draft = { segments: [], rejected: [] };

function tokenValues(segments: TokenInputValue): string[] {
  return segments.flatMap((segment) => (typeof segment === 'string' ? [] : [segment.value]));
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * What the editor shows: the last processed content while its chips match the
 * committed list, else the list with any loose text moved after it (the list
 * changed from outside, like a reset).
 */
function reconcile(segments: TokenInputValue, value: readonly string[]): TokenInputValue {
  if (sameList(tokenValues(segments), value)) return segments;
  const text = segments.filter((segment) => typeof segment === 'string').join('');
  return [...value.map(toToken), ...(text === '' ? [] : [text])];
}

interface Processed {
  readonly segments: TokenInputValue;
  readonly tokens: string[];
  readonly rejected: string[];
  /** Whether any fragment was committed or rejected. */
  readonly settled: boolean;
}

/**
 * Turns separated text into chips where it stands. While typing, the text after
 * the last separator in each run stays editable; with `all` (blur, Enter,
 * paste) every fragment commits. Duplicates drop quietly.
 */
function process(
  next: TokenInputValue,
  separator: RegExp,
  normalize: (fragment: string) => string | null,
  all: boolean,
): Processed {
  const pattern = new RegExp(separator.source, separator.flags.replace('g', ''));
  const segments: (string | Token)[] = [];
  const tokens: string[] = [];
  const rejected: string[] = [];
  let settled = false;
  const pushText = (text: string) => {
    const last = segments.at(-1);
    if (typeof last === 'string') segments[segments.length - 1] = last + text;
    else segments.push(text);
  };
  const pushToken = (token: string) => {
    if (tokens.includes(token)) return;
    tokens.push(token);
    segments.push(toToken(token));
  };

  for (const segment of next) {
    if (typeof segment !== 'string') {
      pushToken(segment.value);
      continue;
    }
    const parts = segment.split(pattern);
    const keep = all ? '' : (parts.pop() ?? '');
    for (const part of parts) {
      if (part.trim() === '') continue;
      settled = true;
      const token = normalize(part);
      if (token === null) rejected.push(part.trim());
      else pushToken(token);
    }
    if (keep !== '') pushText(keep);
  }
  return { segments, tokens, rejected, settled };
}

/**
 * A chip field: type a value and press Enter, a separator or leave the field to
 * turn it into a token. Each chip has its own remove control, Backspace removes
 * the one before the caret, and a pasted list splits into several. Enter while
 * an input method is composing does not commit. Built on UI SDK's token editor,
 * which owns the caret, selection and undo.
 */
function TokenInput({
  value,
  onValueChange,
  normalize = trimmed,
  separator = DEFAULT_SEPARATOR,
  describeRejected = defaultDescribeRejected,
  removeLabel = defaultRemoveLabel,
  onCommit,
  placeholder,
  disabled,
  readOnly,
  id,
  className,
  'aria-describedby': describedBy,
  ...labelling
}: TokenInputProps) {
  const [draft, setDraft] = React.useReducer((_: Draft, next: Draft) => next, EMPTY_DRAFT);
  const statusId = React.useId();
  const sdkValue = reconcile(draft.segments, value);

  const apply = (next: TokenInputValue, all: boolean) => {
    const result = process(next, separator, normalize, all);
    if (!sameList(result.tokens, value)) onValueChange(result.tokens);
    setDraft({
      segments: result.segments,
      rejected: result.settled ? result.rejected : draft.rejected,
    });
  };

  const handleChange = (next: TokenInputValue, details: TokenInputValueChangeDetails) => {
    // Mid-composition text is not the user's final word: never split it.
    if (details.inputType === 'insertCompositionText') {
      setDraft({ segments: next, rejected: draft.rejected });
      return;
    }
    // A pasted or dropped list commits whole, its last item included.
    apply(next, details.reason === 'paste' || details.reason === 'drop');
  };

  const commitDraft = () => {
    apply(sdkValue, true);
    onCommit?.();
  };

  const empty = sdkValue.every((segment) => segment === '');
  const hasRejected = draft.rejected.length > 0;
  const describedByIds = [describedBy, statusId].filter(Boolean).join(' ');

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <UiSdkTokenInput
        value={sdkValue}
        onValueChange={handleChange}
        onSubmit={commitDraft}
        submitShortcut="enter"
        tokenDeletion="whole"
        copy="label"
        {...(disabled !== undefined ? { disabled } : {})}
        {...(readOnly !== undefined ? { readOnly } : {})}
        renderToken={(token) => (
          <TokenInputToken className="mx-0.5 inline-flex items-center gap-1 rounded-badge bg-muted py-0.5 pl-2 pr-1 align-middle text-sm text-foreground data-selected:ring-2 data-selected:ring-ring">
            {token.label}
            <TokenInputTokenRemove
              title={removeLabel(token.label)}
              className="inline-flex size-5 cursor-pointer items-center justify-center rounded-badge text-muted-foreground transition-colors hover:bg-background hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11 data-disabled:pointer-events-none data-readonly:pointer-events-none motion-reduce:transition-none"
            >
              <X aria-hidden="true" className="size-3.5" />
            </TokenInputTokenRemove>
          </TokenInputToken>
        )}
      >
        <div className="relative">
          <TokenInputEditor
            {...labelling}
            {...(id !== undefined ? { id } : {})}
            {...(placeholder !== undefined ? { placeholder } : {})}
            aria-describedby={describedByIds}
            {...(hasRejected ? { 'aria-invalid': true } : {})}
            onBlur={commitDraft}
            className={cn(
              'block min-h-11 w-full cursor-text break-words rounded-control edge bg-surface px-3 py-2 text-base md:pointer-fine:text-sm leading-7 text-foreground ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50 motion-reduce:transition-none',
              hasRejected && 'border-destructive',
            )}
          />
          {/* The editor names its placeholder through aria-placeholder; this is only its picture. A
              transparent edge keeps it on the editor's text line at any theme edge width. */}
          {placeholder !== undefined && empty ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 truncate edge border-transparent px-3 py-2 text-base md:pointer-fine:text-sm leading-7 text-muted-foreground"
            >
              {placeholder}
            </span>
          ) : null}
        </div>
      </UiSdkTokenInput>
      {/* A live status region: it stays mounted so the announcement is heard when it fills. */}
      <output id={statusId} aria-live="polite" className="text-xs text-destructive empty:hidden">
        {hasRejected ? describeRejected(draft.rejected) : ''}
      </output>
    </div>
  );
}

export { TokenInput, type TokenInputProps };
