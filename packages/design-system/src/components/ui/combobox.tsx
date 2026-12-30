import * as React from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { cn } from '@design-system/lib/cn.js';
import {
  Combobox as UiSdkCombobox,
  ComboboxChip as UiSdkComboboxChip,
  ComboboxChipRemove as UiSdkComboboxChipRemove,
  ComboboxChips as UiSdkComboboxChips,
  ComboboxContent as UiSdkComboboxContent,
  ComboboxEmpty as UiSdkComboboxEmpty,
  ComboboxInput as UiSdkComboboxInput,
  ComboboxItem as UiSdkComboboxItem,
  ComboboxItemIndicator as UiSdkComboboxItemIndicator,
  ComboboxItemText as UiSdkComboboxItemText,
  ComboboxList as UiSdkComboboxList,
  ComboboxTrigger as UiSdkComboboxTrigger,
  ComboboxValue as UiSdkComboboxValue,
  createComboboxController,
} from '@ui-sdk/react/combobox';
import { Button } from './button.js';
import { INPUT_FIELD, POPUP_PRESENCE } from './control-classes.js';
import { definedProps } from './sdk-parts.js';
import { listAnnouncement, type ListAnnouncementLabels } from './list-announcement.js';

/*
 * The Combobox family (proposal N12): shadcn's `combobox` shape on UI SDK's `combobox` engine
 * (filtering, the highlight that moves while focus stays in the input, `aria-activedescendant`,
 * chips, dismissal, the top layer). The DS stays generic: the options and their labels come from
 * the caller (a language list built from `Intl.DisplayNames` is the caller's), and the values are
 * strings.
 */

/** One option as data: the value it submits, the label it shows and matches, more words to match. */
interface ComboboxOption {
  readonly value: string;
  readonly label: string;
  /** More words typing matches, such as an ISO code for a language. */
  readonly keywords?: readonly string[] | undefined;
  /** Shown at the item's inline-end in `type-meta`, such as the code itself. */
  readonly meta?: string | undefined;
  readonly disabled?: boolean | undefined;
}

interface ComboboxContextValue {
  readonly options: readonly ComboboxOption[];
  readonly invalid: boolean;
  readonly multiple: boolean;
  /** The chevron, which takes the focus back from a sheet that a finger closed. */
  readonly chevron: React.RefObject<HTMLButtonElement | null>;
  /** The popup, to know which form it had when it closed. */
  readonly content: React.RefObject<HTMLDivElement | null>;
  readonly close: () => void;
  readonly focusInput: () => void;
}

const ComboboxContext = React.createContext<ComboboxContextValue>({
  options: [],
  invalid: false,
  multiple: false,
  chevron: { current: null },
  content: { current: null },
  close: () => {},
  focusInput: () => {},
});

/** Whether a `ComboboxInput` sits inside `ComboboxChips`, which then owns the field's box. */
const ChipsContext = React.createContext(false);

interface ComboboxBaseProps {
  /**
   * The options as data. `ComboboxContent` renders them when it has no children; without it, the
   * options are read from the composed `ComboboxItem`s.
   */
  readonly items?: readonly ComboboxOption[] | undefined;
  /** The input's text. Pass it to control the query. */
  readonly query?: string | undefined;
  readonly defaultQuery?: string | undefined;
  readonly onQueryChange?: ((query: string) => void) | undefined;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /**
   * Called with text that matches no option when it is committed (Enter with nothing highlighted,
   * or leaving the field). The value does not change: the caller shows why through a `FieldError`
   * and `invalid`. Without it, unmatched text is only a query and is dropped on close.
   */
  readonly onUnknownValue?: ((text: string) => void) | undefined;
  /** Marks the field invalid (`aria-invalid`, the destructive edge); a `Field` sets it too. */
  readonly invalid?: boolean | undefined;
  /** How typing narrows the list (default `'contains'` on the label and keywords). */
  readonly filter?: 'contains' | 'startsWith' | false | undefined;
  /** Whether the first match is highlighted while typing, so Enter takes it (default `true`). */
  readonly autoHighlight?: boolean | 'always' | 'selected' | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly name?: string | undefined;
  readonly form?: string | undefined;
  /** Screen-reader announcements for result counts and removed values; each defaults to English. */
  readonly labels?: ListAnnouncementLabels | undefined;
  readonly children?: React.ReactNode;
}

interface ComboboxSingleProps extends ComboboxBaseProps {
  readonly multiple?: false | undefined;
  readonly value?: string | null | undefined;
  readonly defaultValue?: string | null | undefined;
  readonly onValueChange?: ((value: string | null) => void) | undefined;
}

interface ComboboxMultipleProps extends ComboboxBaseProps {
  readonly multiple: true;
  readonly value?: readonly string[] | undefined;
  readonly defaultValue?: readonly string[] | undefined;
  readonly onValueChange?: ((value: string[]) => void) | undefined;
  /** How many values can be chosen; the rest of the options disable once it is reached. */
  readonly maxSelected?: number | undefined;
  /** Whether the input keeps its text after a choice, to pick several matches. */
  readonly keepQuery?: boolean | undefined;
}

type ComboboxProps = ComboboxSingleProps | ComboboxMultipleProps;

/** Reads the options from composed `ComboboxItem`s, through groups and wrappers. */
function collectOptions(node: React.ReactNode, options: ComboboxOption[]): void {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Partial<ComboboxItemProps>>(child)) return;
    const { children, value, label, keywords, meta, disabled } = child.props;
    if (child.type === ComboboxItem) {
      if (typeof value !== 'string') return;
      const text =
        label ??
        (typeof children === 'string' || typeof children === 'number' ? String(children) : value);
      options.push({ value, label: text, keywords, meta, disabled });
      return;
    }
    collectOptions(children, options);
  });
}

/** Cancels a change the engine reports, typed loosely: the SDK's details object carries it. */
interface CancelableDetails {
  readonly cancel: () => void;
}

type FocusReturn = 'input' | 'chevron' | null;

/**
 * The parts the root holds for its sheet. The engine moves the input into the sheet and back, which
 * drops the focus, so the root puts it back when the sheet is gone: in the input after a key, on the
 * chevron after a finger, because focusing the input there would bring up the on-screen keyboard.
 */
function useComboboxSheet() {
  const chevron = React.useRef<HTMLButtonElement>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const back = React.useRef<FocusReturn>(null);
  const controller = React.useMemo(() => createComboboxController<string>(), []);
  const onClose = (reason: string) => {
    const sheet = content.current?.dataset.presentation === 'sheet';
    back.current = sheet ? (reason === 'escape-key' ? 'input' : 'chevron') : null;
  };
  const onClosed = () => {
    const target = back.current;
    back.current = null;
    // After the engine's own return: with less motion the sheet is gone at once, so this runs first
    // and the engine would then move the focus to the page's next control.
    queueMicrotask(() => {
      if (target === 'input') controller.focus();
      if (target === 'chevron') chevron.current?.focus({ preventScroll: true });
    });
  };
  return { chevron, content, controller, onClose, onClosed };
}

type ComboboxSheet = ReturnType<typeof useComboboxSheet>;

/**
 * What both roots hand the engine: the plain options, the label lookup, and the unknown-value
 * guard. Unmatched text reaches `onValueChange` only with a custom value allowed; it is then
 * refused there (`refuse`) and handed to `onUnknownValue`, so the value never holds an unknown
 * code. The engine empties the input after the refused commit; that one clear is refused too, so
 * the rejected text stays in the field for the person to correct, beside the error that names it.
 */
function useEngineOptions(
  props: ComboboxBaseProps,
  options: readonly ComboboxOption[],
  sheet: ComboboxSheet,
) {
  const {
    filter,
    query,
    defaultQuery,
    open,
    defaultOpen,
    disabled,
    readOnly,
    required,
    name,
    form,
    labels: announcementLabels,
  } = props;
  const { onQueryChange, onOpenChange, onUnknownValue, autoHighlight = true } = props;
  const labels = React.useMemo(
    () => new Map(options.map((option) => [option.value, option.label])),
    [options],
  );
  const refused = React.useRef<string | null>(null);

  const refuse = (text: string, details: CancelableDetails) => {
    details.cancel();
    refused.current = text;
    onUnknownValue?.(text);
  };

  const shared = {
    ...definedProps({ filter, query, defaultQuery, open, defaultOpen }),
    ...definedProps({ disabled, readOnly, required, name, form }),
    presentation: 'auto' as const,
    autoHighlight,
    allowCustomValue: onUnknownValue !== undefined,
    announcement: listAnnouncement(announcementLabels),
    ...(announcementLabels?.loading !== undefined
      ? { pendingAnnouncement: announcementLabels.loading }
      : {}),
    itemToLabel: (value: string) => labels.get(value) ?? value,
    onQueryChange: (next: string, details: CancelableDetails) => {
      const keep = refused.current !== null && next === '';
      refused.current = null;
      if (keep) {
        details.cancel();
        return;
      }
      onQueryChange?.(next);
    },
    onOpenChange: (next: boolean, details: { readonly reason: string }) => {
      if (!next) sheet.onClose(details.reason);
      onOpenChange?.(next);
    },
    onOpenChangeComplete: (next: boolean) => {
      if (!next) sheet.onClosed();
    },
  };
  const isUnknown = (value: string) =>
    onUnknownValue !== undefined && !options.some((option) => option.value === value);

  return { shared, refuse, isUnknown };
}

interface RootParts {
  readonly options: readonly ComboboxOption[];
  readonly sheet: ComboboxSheet;
}

function SingleRoot({ options, sheet, ...props }: ComboboxSingleProps & RootParts) {
  const { shared, refuse, isUnknown } = useEngineOptions(props, options, sheet);
  return (
    <UiSdkCombobox
      controller={sheet.controller}
      {...shared}
      {...definedProps({ value: props.value, defaultValue: props.defaultValue })}
      onValueChange={(next: string | null, details: CancelableDetails) => {
        if (next !== null && isUnknown(next)) refuse(next, details);
        else props.onValueChange?.(next);
      }}
    >
      {props.children}
    </UiSdkCombobox>
  );
}

function MultipleRoot({ options, sheet, ...props }: ComboboxMultipleProps & RootParts) {
  const { shared, refuse, isUnknown } = useEngineOptions(props, options, sheet);
  return (
    <UiSdkCombobox<string, true>
      controller={sheet.controller}
      {...shared}
      multiple
      {...definedProps({
        value: props.value && [...props.value],
        defaultValue: props.defaultValue && [...props.defaultValue],
        maxSelected: props.maxSelected,
        keepQuery: props.keepQuery,
      })}
      onValueChange={(next: string[], details: CancelableDetails) => {
        const unknown = next.find(isUnknown);
        if (unknown !== undefined) refuse(unknown, details);
        else props.onValueChange?.(next);
      }}
    >
      {props.children}
    </UiSdkCombobox>
  );
}

/** The root: holds the field (`ComboboxInput`, or `ComboboxChips` around it) and its content. */
function Combobox(props: ComboboxProps) {
  const { items, invalid = false, children } = props;
  const options = React.useMemo(() => {
    if (items !== undefined) return items;
    const collected: ComboboxOption[] = [];
    collectOptions(children, collected);
    return collected;
  }, [children, items]);
  const sheet = useComboboxSheet();
  const { chevron, content, controller } = sheet;
  const multiple = props.multiple === true;
  const context = React.useMemo(
    () => ({
      options,
      invalid,
      multiple,
      chevron,
      content,
      close: () => controller.close(),
      focusInput: () => controller.focus(),
    }),
    [options, invalid, multiple, chevron, content, controller],
  );

  return (
    <ComboboxContext value={context}>
      {props.multiple === true ? (
        <MultipleRoot {...props} options={options} sheet={sheet} />
      ) : (
        <SingleRoot {...props} options={options} sheet={sheet} />
      )}
    </ComboboxContext>
  );
}

/** The chevron that opens the list; out of the tab order (the input opens it from the keyboard). */
function ComboboxChevron({ label }: { readonly label: string }) {
  const { chevron } = React.use(ComboboxContext);
  return (
    <UiSdkComboboxTrigger
      ref={chevron}
      aria-label={label}
      className="absolute inset-y-0 right-0 flex w-9 cursor-default items-center justify-center rounded-control text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-disabled:cursor-not-allowed [&_svg]:size-4 [&_svg]:transition-transform [&_svg]:duration-quick data-open:[&_svg]:rotate-180 motion-reduce:[&_svg]:transition-none"
    >
      <ChevronDown aria-hidden="true" />
    </UiSdkComboboxTrigger>
  );
}

/** The Done button, while the list is a sheet. */
function sheetDone(content: HTMLElement | null): HTMLElement | null {
  return content?.dataset.presentation === 'sheet'
    ? content.querySelector<HTMLElement>('[data-slot="combobox-done"]')
    : null;
}

interface ComboboxInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'children' | 'readOnly' | 'type'
> {
  /** The chevron button's name (it is out of the tab order but reachable by pointer). */
  readonly triggerLabel?: string | undefined;
}

/**
 * The text field. On its own it is the `Input` box (DESIGN.md §7.4: 40px, 44px on a coarse pointer)
 * with a chevron at inline-end; inside `ComboboxChips` it is the bare text run after the chips.
 */
const ComboboxInput = React.forwardRef<HTMLInputElement, ComboboxInputProps>(
  (
    {
      triggerLabel = 'Show options',
      className,
      'aria-invalid': ariaInvalid,
      onKeyDownCapture,
      ...props
    },
    ref,
  ) => {
    const { invalid, content } = React.use(ComboboxContext);
    const inChips = React.use(ChipsContext);
    const markedInvalid = invalid || ariaInvalid === true || ariaInvalid === 'true';
    const input = (
      <UiSdkComboboxInput
        ref={ref}
        {...definedProps(props)}
        {...(markedInvalid ? { 'aria-invalid': true } : {})}
        onKeyDownCapture={(event: React.KeyboardEvent<HTMLInputElement>) => {
          onKeyDownCapture?.(event);
          if (event.key !== 'Tab') return;
          // Tab closes a dropdown; in the sheet it goes to the button beside the field.
          const done = sheetDone(content.current);
          if (done === null) return;
          event.preventDefault();
          event.stopPropagation();
          done.focus();
        }}
        className={cn(
          inChips
            ? 'h-7 min-w-16 flex-1 bg-transparent text-base md:pointer-fine:text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed'
            : cn(INPUT_FIELD, 'rounded-control pr-9', markedInvalid && 'border-destructive'),
          className,
        )}
      />
    );
    if (inChips) return input;
    return (
      <div data-slot="combobox-field" className="relative w-full">
        {input}
        <ComboboxChevron label={triggerLabel} />
      </div>
    );
  },
);
ComboboxInput.displayName = 'ComboboxInput';

function defaultRemoveLabel(label: string): string {
  return `Remove ${label}`;
}

interface ComboboxChipsProps extends React.HTMLAttributes<HTMLDivElement> {
  /** A chip remove button's name, from the chip's label (default `Remove <label>`). */
  readonly removeLabel?: ((label: string) => string) | undefined;
  /** The chevron button's name. */
  readonly triggerLabel?: string | undefined;
}

/**
 * The multiple field: the chosen values as chips, then the `ComboboxInput` it holds, in one box
 * that matches the Input (and TokenInput's chips). Each chip has a remove button; Backspace in the
 * empty input removes the last chip and the arrow keys move between chips.
 */
const ComboboxChips = React.forwardRef<HTMLDivElement, ComboboxChipsProps>(
  (
    {
      removeLabel = defaultRemoveLabel,
      triggerLabel = 'Show options',
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const { invalid } = React.use(ComboboxContext);
    return (
      <UiSdkComboboxChips
        ref={ref}
        {...definedProps(props)}
        className={cn(
          'relative flex min-h-10 w-full cursor-text flex-wrap items-center gap-1 rounded-control edge bg-surface py-1 pl-2 pr-9 text-base md:pointer-fine:text-sm pointer-coarse:min-h-11 ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50',
          invalid && 'border-destructive',
          className,
        )}
      >
        <UiSdkComboboxValue>
          {(state) =>
            (Array.isArray(state.value) ? (state.value as unknown[]) : []).map((value, index) => {
              const label = state.labels[index] ?? String(value);
              return (
                <UiSdkComboboxChip
                  key={String(value)}
                  value={value}
                  className="inline-flex items-center gap-1 rounded-badge bg-muted py-0.5 pl-2 pr-1 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {label}
                  <UiSdkComboboxChipRemove
                    aria-label={removeLabel(label)}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded-badge text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11 data-disabled:pointer-events-none motion-reduce:transition-none"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </UiSdkComboboxChipRemove>
                </UiSdkComboboxChip>
              );
            })
          }
        </UiSdkComboboxValue>
        <ChipsContext value>{children}</ChipsContext>
        <ComboboxChevron label={triggerLabel} />
      </UiSdkComboboxChips>
    );
  },
);
ComboboxChips.displayName = 'ComboboxChips';

interface ComboboxContentProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly side?: 'top' | 'bottom' | undefined;
  readonly align?: 'start' | 'center' | 'end' | undefined;
  readonly sideOffset?: number | undefined;
  readonly collisionPadding?: number | undefined;
  /** Shown, and announced, while nothing matches the query. */
  readonly emptyMessage?: React.ReactNode;
  /** A muted heading line above the list, e.g. the current match count and query. */
  readonly header?: React.ReactNode;
  /** The button that closes the sheet of a `multiple` combobox, which stays open after a choice. */
  readonly doneLabel?: string | undefined;
}

/**
 * The popup (DESIGN.md §7.4): SelectContent's material (the popover fill, the theme's edge, the
 * control radius, the third elevation step) and the shared popup presence. It is at least as wide
 * as the field, never wider than the screen, and scrolls its list within the space left in the
 * viewport. On a small touch screen it is a bottom sheet, like Select: the engine moves the input
 * into the sheet's header. A `multiple` one stays open after a choice, so its sheet has a Done button
 * beside the input. Without children it renders the root's `items`.
 */
const ComboboxContent = React.forwardRef<HTMLDivElement, ComboboxContentProps>(
  (
    {
      side = 'bottom',
      align = 'start',
      sideOffset = 4,
      collisionPadding = 8,
      emptyMessage = 'No matches',
      header,
      doneLabel = 'Done',
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const { options, multiple, content, close, focusInput } = React.use(ComboboxContext);
    React.useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(
      ref,
      () => content.current,
      [content],
    );
    return (
      <UiSdkComboboxContent
        ref={content}
        {...definedProps(props)}
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'group/combobox z-50 flex min-w-40 select-list-min select-popup-max flex-col overflow-hidden rounded-control edge bg-popover text-popover-foreground shadow-lg outline-none',
          POPUP_PRESENCE,
          'select-sheet',
          className,
        )}
      >
        {multiple ? (
          <Button
            type="button"
            variant="ghost"
            data-slot="combobox-done"
            className="select-sheet-done"
            onClick={close}
            onKeyDown={(event) => {
              if (event.key !== 'Tab') return;
              // The field and Done are the sheet's only stops: the page is still behind it.
              event.preventDefault();
              focusInput();
            }}
          >
            {doneLabel}
          </Button>
        ) : null}
        {header === undefined || header === null || header === false ? null : (
          <p
            data-slot="combobox-header"
            className="border-b border-border px-3 py-2 type-eyebrow text-muted-foreground"
          >
            {header}
          </p>
        )}
        <UiSdkComboboxEmpty className="px-3 py-4 text-center type-meta text-muted-foreground empty:hidden">
          {emptyMessage}
        </UiSdkComboboxEmpty>
        <UiSdkComboboxList className="scroll-fade-overlay-y scroll-fade-inset-1 min-h-0 overflow-y-auto overscroll-contain p-1 empty:hidden">
          {children ??
            options.map((option) => (
              <ComboboxItem
                key={option.value}
                value={option.value}
                label={option.label}
                keywords={option.keywords}
                meta={option.meta}
                disabled={option.disabled}
              />
            ))}
        </UiSdkComboboxList>
      </UiSdkComboboxContent>
    );
  },
);
ComboboxContent.displayName = 'ComboboxContent';

interface ComboboxItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange' | 'onSelect'
> {
  readonly value: string;
  /** The text the field shows once chosen and typing matches; defaults to plain-text children. */
  readonly label?: string | undefined;
  readonly keywords?: readonly string[] | undefined;
  /** A secondary token at inline-end in `type-meta`, such as a language code. */
  readonly meta?: string | undefined;
  readonly disabled?: boolean | undefined;
}

/**
 * An option: the label with the matched run in bold, the meta token, and the check at inline-end
 * while chosen. The highlight is the accent fill; while the keyboard moves it, the
 * inset focus ring marks it too (the fill alone sits near the popover, as on the Menu).
 */
const ComboboxItem = React.forwardRef<HTMLDivElement, ComboboxItemProps>(
  ({ value, label, keywords, meta, disabled, className, children, ...props }, ref) => (
    <UiSdkComboboxItem
      ref={ref}
      {...definedProps(props)}
      value={value}
      {...(label !== undefined ? { label } : {})}
      {...(keywords !== undefined ? { keywords: [...keywords] } : {})}
      {...(disabled !== undefined ? { disabled } : {})}
      className={cn(
        'relative flex min-h-8 w-full cursor-default select-none items-center gap-2 rounded-control-sm py-1.5 ps-2 pe-8 text-sm outline-none pointer-coarse:min-h-11 data-highlighted:bg-accent data-highlighted:text-accent-foreground group-data-[modality=keyboard]/combobox:data-highlighted:ring-2 group-data-[modality=keyboard]/combobox:data-highlighted:ring-inset group-data-[modality=keyboard]/combobox:data-highlighted:ring-ring data-disabled:pointer-events-none data-disabled:opacity-50',
        className,
      )}
    >
      <span className="absolute end-2 flex size-4 items-center justify-center">
        <UiSdkComboboxItemIndicator>
          <Check aria-hidden="true" className="size-4" />
        </UiSdkComboboxItemIndicator>
      </span>
      <UiSdkComboboxItemText className="min-w-0 flex-1 truncate [&_mark]:bg-transparent [&_mark]:font-semibold [&_mark]:text-current">
        {children ?? label ?? value}
      </UiSdkComboboxItemText>
      {meta !== undefined ? (
        <span className="ml-auto shrink-0 type-meta text-muted-foreground">{meta}</span>
      ) : null}
    </UiSdkComboboxItem>
  ),
);
ComboboxItem.displayName = 'ComboboxItem';

export {
  Combobox,
  ComboboxInput,
  ComboboxChips,
  ComboboxContent,
  ComboboxItem,
  type ComboboxOption,
};
