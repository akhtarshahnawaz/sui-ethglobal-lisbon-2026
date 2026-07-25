'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Circle, CircleAlert, Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDuration, formatTimestamp } from '@/lib/format';

/**
 * The vertical stepper both bridge flows render into.
 *
 * This component is what makes a 70-minute wait feel like a process rather than
 * a form that swallowed money. The rules that make it work:
 *
 *   - counters update in place; the layout never reflows as a number changes
 *   - the active step always says what is happening RIGHT NOW, not what will
 *     happen eventually
 *   - a reached step keeps its timestamp, so the history is legible after
 *     the fact
 */

export type StepState = 'done' | 'active' | 'pending' | 'failed';

export interface Step {
  key: string;
  title: string;
  /** Shown under the title. Live text for the active step. */
  detail?: React.ReactNode;
  state: StepState;
  /** When this step was reached. Rendered right-aligned. */
  timestampMs?: number | null;
}

export function Lifecycle({ steps }: { steps: Step[] }) {
  return (
    <ol className="relative">
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        return (
          <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0">
            {!isLast && (
              <span
                aria-hidden
                className={cn(
                  'absolute top-6 left-[11px] h-[calc(100%-16px)] w-px',
                  step.state === 'done' ? 'bg-[--color-positive]/40' : 'bg-line',
                )}
              />
            )}

            <StepIcon state={step.state} />

            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <p
                  className={cn(
                    'text-[13px] font-medium',
                    step.state === 'pending' && 'text-fg-subtle',
                    step.state === 'active' && 'text-fg',
                    step.state === 'done' && 'text-fg-muted',
                    step.state === 'failed' && 'text-[--color-negative]',
                  )}
                >
                  {step.title}
                </p>
                {step.timestampMs ? (
                  <time
                    dateTime={new Date(step.timestampMs).toISOString()}
                    title={formatTimestamp(step.timestampMs)}
                    className="tnum text-fg-subtle shrink-0 text-[11px]"
                  >
                    {new Date(step.timestampMs).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                ) : null}
              </div>
              {step.detail ? (
                <div className="text-fg-muted mt-1 text-[12px] leading-4">{step.detail}</div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function StepIcon({ state }: { state: StepState }) {
  const base = 'flex size-[23px] shrink-0 items-center justify-center rounded-full border';
  if (state === 'done') {
    return (
      <span className={cn(base, 'border-[--color-positive]/40 bg-[--color-positive]/15')}>
        <Check className="size-3 text-[--color-positive]" />
      </span>
    );
  }
  if (state === 'active') {
    return (
      <span className={cn(base, 'border-accent/40 bg-accent-muted')}>
        <Loader2 className="text-accent size-3 animate-spin" />
      </span>
    );
  }
  if (state === 'failed') {
    return (
      <span className={cn(base, 'border-[--color-negative]/40 bg-[--color-negative]/15')}>
        <CircleAlert className="size-3 text-[--color-negative]" />
      </span>
    );
  }
  return (
    <span className={cn(base, 'border-line bg-surface-2')}>
      <Circle className="text-fg-subtle size-2" />
    </span>
  );
}

/**
 * Live countdown to a fixed instant.
 *
 * Ticks once a second and renders through formatDuration, which tightens
 * granularity as it shrinks so the last minute reads in seconds.
 */
export function Countdown({ toMs, onElapsed }: { toMs: number; onElapsed?: () => void }) {
  const [remaining, setRemaining] = useState(() => toMs - Date.now());

  /**
   * Held in a ref rather than a dependency. Callers pass an inline arrow, so a
   * new reference arrives on every render — and since this component re-renders
   * once a second, putting it in the dep array would tear down and rebuild the
   * interval on every tick.
   */
  const onElapsedRef = useRef(onElapsed);
  useEffect(() => {
    onElapsedRef.current = onElapsed;
  }, [onElapsed]);

  useEffect(() => {
    setRemaining(toMs - Date.now());
    const id = setInterval(() => {
      const next = toMs - Date.now();
      setRemaining(next);
      if (next <= 0) {
        clearInterval(id);
        onElapsedRef.current?.();
      }
    }, 1000);
    return () => clearInterval(id);
  }, [toMs]);

  if (remaining <= 0) return <span className="tnum">any moment now</span>;
  return <span className="tnum">{formatDuration(remaining)}</span>;
}

/**
 * Live "time since" counter.
 *
 * Exists because "waiting" with no elapsed time is indistinguishable from
 * "stuck". Knowing a step started four minutes ago rather than four hours ago
 * is the difference between patience and a support request, and it costs one
 * line of text.
 *
 * Ticks every 15s — this is a minutes-scale reading, not a countdown.
 */
export function Elapsed({ since }: { since: number }) {
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => clearInterval(id);
  }, []);

  return <span className="tnum">{formatDuration(Date.now() - since)}</span>;
}
