import { TriangleAlert, ArrowLeft, RefreshCw } from '../icons/index.js';
import { Alert, AlertDescription, AlertTitle } from './ui/alert.js';
import { StateFrame } from './state-frame.js';
import { Button } from './ui/button.js';

export interface ErrorStateDetailsAction {
  /** Plain words, e.g. "Copy details". */
  label: string;
  onClick: () => void;
  /** Announced beside the buttons once the action ran; omitted while idle. */
  status?: 'idle' | 'copied' | 'failed';
  /** Shown after a failed copy so the user can select it by hand. Never a secret. */
  fallbackText?: string;
}

export interface ErrorStateLabels {
  back: string;
  retry: string;
  copied: string;
  copyFailed: string;
}

const DEFAULT_LABELS: ErrorStateLabels = {
  back: 'Go Back',
  retry: 'Retry',
  copied: 'Copied',
  copyFailed: 'Couldn’t copy',
};

export interface ErrorStateProps {
  title: string;
  message: string;
  providerName?: string;
  onRetry?: () => void;
  onBack?: () => void;
  /** A secondary action such as copying a redacted failure summary. */
  detailsAction?: ErrorStateDetailsAction;
  /** Localised copy for the built-in controls; each key falls back to the English default. */
  labels?: Partial<ErrorStateLabels>;
}

/**
 * The alert is the state's panel: its destructive border and tint are the only chrome,
 * so a second bordered wrapper would draw the same grouping twice (DESIGN.md §7.4,
 * feedback uses the shared StateFrame).
 */
export function ErrorState({
  title,
  message,
  providerName,
  onRetry,
  onBack,
  detailsAction,
  labels,
}: ErrorStateProps) {
  const copy = { ...DEFAULT_LABELS, ...labels };
  return (
    <StateFrame padding="page" align="center" className="@container w-full">
      {/* §2.6: the theme's hero texture as an offset plate behind the alert, like a screentone
          shadow. An opaque backing keeps it from showing through the alert's tint, so it is never
          under text. */}
      <div className="relative isolate w-full max-w-lg @4xl:max-w-none">
        <span
          aria-hidden="true"
          data-state-texture=""
          className="texture-hero pointer-events-none absolute inset-0 -z-10 translate-x-2 translate-y-2 rounded-box"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 rounded-box bg-background"
        />
        <Alert variant="destructive" className="p-6">
          <TriangleAlert />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription className="text-sm text-muted-foreground">
            {providerName && <span className="font-medium text-foreground">{providerName}: </span>}
            {message}
          </AlertDescription>

          {(onBack || onRetry || detailsAction) && (
            <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
              {onBack && (
                <Button variant="outline" onClick={onBack}>
                  <ArrowLeft />
                  {copy.back}
                </Button>
              )}
              {detailsAction && (
                <Button variant="outline" onClick={detailsAction.onClick}>
                  {detailsAction.label}
                </Button>
              )}
              {onRetry && (
                <Button onClick={onRetry}>
                  <RefreshCw />
                  {copy.retry}
                </Button>
              )}
              {detailsAction?.status === 'copied' && <output>{copy.copied}</output>}
              {detailsAction?.status === 'failed' && <output>{copy.copyFailed}</output>}
              {detailsAction?.status === 'failed' && detailsAction.fallbackText !== undefined && (
                <code className="type-body basis-full text-muted-foreground">
                  {detailsAction.fallbackText}
                </code>
              )}
            </div>
          )}
        </Alert>
      </div>
    </StateFrame>
  );
}
