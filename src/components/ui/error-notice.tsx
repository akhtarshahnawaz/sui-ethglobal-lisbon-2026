'use client';

import { useState } from 'react';
import { AlertCircle, Check, ChevronDown, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { NormalisedError } from '@/lib/errors';

/**
 * The only way an error reaches the screen.
 *
 * Structure is always: what happened, then what to do about it. Raw text is
 * available behind a disclosure for the copy-diagnostics path, never by default
 * — a stack trace on a finance surface reads as broken software even when the
 * underlying failure is benign.
 */
export function ErrorNotice({
  error,
  onDismiss,
}: {
  error: NormalisedError;
  onDismiss?: () => void;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  // A user rejecting in their wallet is not a failure — it should not look like one.
  const soft = error.tier === 'signing' || error.tier === 'network';

  return (
    <div
      role="alert"
      className={cn(
        'rounded-md border p-3',
        soft ? 'border-line bg-surface-2' : 'border-negative/30 bg-negative-muted',
      )}
    >
      <div className="flex items-start gap-2.5">
        {soft ? (
          <Info className="text-fg-muted mt-px size-4 shrink-0" />
        ) : (
          <AlertCircle className="mt-px size-4 shrink-0 text-[--color-negative]" />
        )}

        <div className="min-w-0 flex-1">
          <p className={cn('text-[13px] font-medium', !soft && 'text-[--color-negative]')}>
            {error.title}
          </p>
          {error.detail && (
            <p className="text-fg-muted mt-1 text-[12px] leading-4">{error.detail}</p>
          )}

          {error.tier !== 'preflight' && error.tier !== 'signing' && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowRaw((v) => !v)}
                className="text-fg-subtle hover:text-fg-muted inline-flex items-center gap-1 text-[11px]"
              >
                <ChevronDown className={cn('size-3 transition-transform', showRaw && 'rotate-180')} />
                Diagnostics
              </button>
              {showRaw && (
                <div className="mt-1.5">
                  <pre className="bg-inset text-fg-subtle max-h-32 overflow-auto rounded p-2 text-[11px] leading-4 whitespace-pre-wrap">
                    {error.raw}
                  </pre>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(error.raw).then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1600);
                      });
                    }}
                    className="text-fg-subtle hover:text-fg-muted mt-1.5 inline-flex items-center gap-1 text-[11px]"
                  >
                    {copied ? <Check className="size-3" /> : null}
                    {copied ? 'Copied' : 'Copy diagnostics'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="text-fg-subtle hover:text-fg -mt-0.5 -mr-1 inline-flex size-6 items-center justify-center rounded"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
