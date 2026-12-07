import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from './ui/alert.js';
import { StateFrame } from './state-frame.js';
import { Button } from './ui/button.js';

export interface ErrorStateProps {
  title: string;
  message: string;
  providerName?: string;
  onRetry?: () => void;
  onBack?: () => void;
}

/**
 * The alert is the state's panel: its destructive border and tint are the only chrome,
 * so a second bordered wrapper would draw the same grouping twice (DESIGN.md §7.4,
 * feedback uses the shared StateFrame).
 */
export function ErrorState({ title, message, providerName, onRetry, onBack }: ErrorStateProps) {
  return (
    <StateFrame padding="page" align="center">
      <Alert variant="destructive" className="max-w-lg p-6">
        <AlertTriangle />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription className="text-sm text-muted-foreground">
          {providerName && <span className="font-medium text-foreground">{providerName}: </span>}
          {message}
        </AlertDescription>

        {(onBack || onRetry) && (
          <div className="mt-6 flex justify-end gap-3">
            {onBack && (
              <Button variant="outline" onClick={onBack}>
                <ArrowLeft />
                Go Back
              </Button>
            )}
            {onRetry && (
              <Button onClick={onRetry}>
                <RefreshCw />
                Retry
              </Button>
            )}
          </div>
        )}
      </Alert>
    </StateFrame>
  );
}
