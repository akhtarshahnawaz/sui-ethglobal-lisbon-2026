'use client';

import { Activity, ShieldAlert, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Amount } from '@/components/ui/amount';
import { Card, CardHeader, FieldRow, Skeleton, StatusPill } from '@/components/ui/primitives';
import { formatDuration } from '@/lib/format';
import { useGuardianStatus, useHashiConfig } from '@/hooks/use-hashi';

/**
 * Protocol transparency panel.
 *
 * Most bridge front ends show a form and nothing else. Surfacing the governance
 * parameters and the guardian's withdrawal capacity is what separates something
 * that looks like a financial product from something that looks like a demo —
 * and it costs nothing, because the SDK already returns all of it.
 */
export function ProtocolStatus() {
  const { data: config, isLoading, isError } = useHashiConfig();

  return (
    <Card tone="muted">
      <CardHeader
        icon={<ShieldCheck className="size-4" />}
        tone={config?.paused ? 'negative' : 'positive'}
        title="Protocol status"
        description="Live parameters from the Hashi governance object"
        action={
          config ? (
            config.paused ? (
              <StatusPill tone="danger">Paused</StatusPill>
            ) : (
              <StatusPill tone="success">Operational</StatusPill>
            )
          ) : null
        }
      />

      <div className="px-5 py-3">
        {isLoading && (
          <div className="space-y-3 py-1">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        )}

        {isError && (
          <p className="text-fg-muted py-4 text-[13px]">
            Could not read protocol state. The Sui node may be unreachable — this retries
            automatically.
          </p>
        )}

        {config && (
          <>
            <FieldRow
              label="Minimum deposit"
              hint="Bitcoin below this amount is rejected by the protocol, not by this app."
            >
              <Amount sats={config.bitcoinDepositMinimum} unit="BTC" size="sm" />
            </FieldRow>
            <FieldRow label="Minimum withdrawal">
              <Amount sats={config.bitcoinWithdrawalMinimum} unit="hBTC" size="sm" />
            </FieldRow>
            <FieldRow
              label="Confirmations required"
              hint="Signet blocks the committee waits for before approving a deposit. Signet targets 10 minutes a block but has been running nearer 20, so expect this to take a couple of hours."
            >
              <span className="tnum text-[15px]">{config.bitcoinConfirmationThreshold.toString()}</span>
            </FieldRow>
            <FieldRow
              label="Post-approval delay"
              hint="A safety window after committee approval, before hBTC can be minted."
            >
              <span className="tnum text-[15px]">
                {formatDuration(Number(config.bitcoinDepositTimeDelayMs))}
              </span>
            </FieldRow>
            <FieldRow
              label="Cancellation cooldown"
              hint="How long after requesting a withdrawal you must wait before you are allowed to cancel it."
            >
              <span className="tnum text-[15px]">
                {formatDuration(Number(config.withdrawalCancellationCooldownMs))}
              </span>
            </FieldRow>
            <FieldRow
              label="Worst-case network fee"
              hint="The maximum Bitcoin network fee the committee may deduct from a withdrawal."
            >
              <Amount sats={config.worstCaseNetworkFee} unit="BTC" size="sm" />
            </FieldRow>
          </>
        )}
      </div>

      <GuardianCapacity />
    </Card>
  );
}

/**
 * Guardian rate limiter.
 *
 * Rendered as its own block with its own failure state on purpose. The guardian
 * endpoint has been returning HTTP 464 during development, and a secondary
 * service being down must degrade to a single line of text rather than taking
 * the protocol panel with it.
 */
function GuardianCapacity() {
  const { data, isLoading, isError } = useGuardianStatus();

  return (
    <div className="border-line-subtle border-t px-5 py-4">
      <div className="mb-2 flex items-center gap-2">
        {isError ? (
          <ShieldAlert className="text-fg-subtle size-3.5" />
        ) : (
          <ShieldCheck className="text-fg-muted size-3.5" />
        )}
        <span className="text-fg-muted text-[13px] font-medium">Withdrawal capacity</span>
        {data && (
          <span
            className={cn(
              'tnum ml-auto text-[12px] font-medium',
              // Capacity is a headroom figure: full is healthy, empty is not.
              data.bucketFillPercent >= 50
                ? 'text-positive'
                : data.bucketFillPercent >= 20
                  ? 'text-warning'
                  : 'text-negative',
            )}
          >
            {data.bucketFillPercent.toFixed(0)}%
          </span>
        )}
      </div>

      {isLoading && <Skeleton className="h-1.5 w-full rounded-full" />}

      {isError && (
        <p className="text-fg-subtle text-[12px] leading-4">
          Guardian service is unreachable, so remaining capacity cannot be shown. Deposits and
          withdrawals are unaffected.
        </p>
      )}

      {data && (
        <>
          <div className="bg-well ring-line-subtle h-1.5 w-full overflow-hidden rounded-full ring-1 ring-inset">
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-500',
                data.bucketFillPercent >= 50
                  ? 'bg-positive'
                  : data.bucketFillPercent >= 20
                    ? 'bg-warning'
                    : 'bg-negative',
              )}
              style={{ width: `${Math.min(100, Math.max(0, data.bucketFillPercent))}%` }}
            />
          </div>
          <div className="text-fg-subtle mt-2 flex items-center justify-between text-[12px]">
            <span className="inline-flex items-center gap-1">
              <Activity className="size-3" />
              <Amount sats={data.availableNowSats} unit="BTC" size="sm" /> available now
            </span>
            {data.fullAtSecs !== null && (
              <span>
                refills in {formatDuration(Number(data.fullAtSecs) * 1000 - Date.now())}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
