'use client';

import { useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { ArrowRight, Check, PenLine } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import {
  AddressChip,
  Card,
  CardHeader,
  FieldRow,
} from '@/components/ui/primitives';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import {
  SATS_PER_BTC,
  fixedToUsd,
  formatDuration,
  formatPercent,
  formatUsd,
  tryParseHbtc,
  usdToFixed,
} from '@/lib/format';
import { suiTxUrl } from '@/lib/config';
import type { SeriesDefinition } from '@/lib/options/config';
import {
  seriesState,
  writeBlockedReason,
  type OnChainSeries,
} from '@/lib/options/series';
import { buildWriteCall } from '@/lib/sui/satoshiflow';
import { useExecuteTransaction } from '@/lib/sui/execute';

/**
 * Write a covered call.
 *
 * The summary below the input is the part that matters. A writer is selling
 * their upside, and the numbers that describe what they just agreed to — the
 * cap, and how much upside is being given away at today's spot — are shown
 * before the button, not after the signature. Break-even and the payoff curve
 * sit alongside in the pricing panel, next to the assumption that moves them.
 */
export function WriteForm({
  definition,
  series,
  balanceSats,
  spotUsd,
  volatility,
  nowMs,
  onWritten,
}: {
  definition: SeriesDefinition;
  series: OnChainSeries;
  balanceSats: bigint;
  spotUsd: bigint | null;
  volatility: number;
  nowMs: number;
  onWritten: (digest: string) => void;
}) {
  const account = useCurrentAccount();
  const { execute, isPending } = useExecuteTransaction();

  const [raw, setRaw] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<NormalisedError | null>(null);
  const [digest, setDigest] = useState<string | null>(null);

  const amountSats = useMemo(() => tryParseHbtc(raw) ?? 0n, [raw]);
  const state = seriesState(series, { nowMs, spotUsd, volatility });

  const blocked = writeBlockedReason(series, nowMs, balanceSats, amountSats);
  const parseFailed = raw.trim().length > 0 && tryParseHbtc(raw) === null;

  // Premium scales with the collateral: the fair value is quoted per whole
  // hBTC, and the writer is locking `amountSats` of it.
  const units = Number(amountSats) / Number(SATS_PER_BTC);
  const premiumTotal = state.fairPremium === null ? null : state.fairPremium * units;
  const strike = fixedToUsd(series.strikeUsd);

  // What is being given away: at today's spot, how far above the strike the
  // price would have to go before the cap costs more than the premium.
  const spot = spotUsd ? fixedToUsd(spotUsd) : null;
  const upsideCapped = spot !== null ? (strike - spot) / spot : null;

  async function submit() {
    if (!account || blocked || isPending) return;
    setError(null);
    try {
      const tx = buildWriteCall({
        series: definition,
        seriesObjectId: series.objectId,
        amountSats,
        sender: account.address,
      });
      const result = await execute(tx);
      setDigest(result.digest);
      setRaw('');
      setTouched(false);
      onWritten(result.digest);
    } catch (caught) {
      setError(normaliseError(caught));
    }
  }

  return (
    <Card tone="primary">
      <CardHeader
        icon={<PenLine className="size-4" />}
        tone="accent"
        title="Write a covered call"
        description={`Lock hBTC as collateral and mint ${definition.symbol} to sell.`}
      />

      <div className="space-y-4 px-5 py-5">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <label htmlFor="write-amount" className="text-fg-muted text-[13px] font-medium">
              Collateral to lock
            </label>
            <button
              type="button"
              onClick={() => setRaw((Number(balanceSats) / Number(SATS_PER_BTC)).toFixed(8))}
              className="text-accent hover:text-accent-hover text-[12px] font-medium"
            >
              Max <Amount sats={balanceSats} unit={null} size="sm" className="text-inherit" />
            </button>
          </div>
          <div className="border-line bg-well focus-within:border-accent/60 focus-within:ring-accent/15 flex items-center rounded-md border px-3 transition-colors focus-within:ring-2">
            <input
              id="write-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00000000"
              value={raw}
              onBlur={() => setTouched(true)}
              onChange={(event) => setRaw(event.target.value)}
              className="tnum text-fg placeholder:text-fg-subtle h-11 min-w-0 flex-1 bg-transparent text-right text-[17px] outline-none"
            />
            <span className="text-fg-muted ml-2 text-[13px] font-medium">hBTC</span>
          </div>
          {touched && parseFailed && (
            <p className="mt-1.5 text-[12px] text-negative">
              Enter an amount in hBTC, up to eight decimal places.
            </p>
          )}
          <p className="text-fg-subtle mt-1.5 text-[12px] leading-4">
            You will receive the same number of {definition.symbol} tokens — the vault is
            collateralised one for one.
          </p>
        </div>

        <div className="border-line-subtle border-t pt-2">
          <FieldRow label="Collateral locked">
            <Amount sats={amountSats} size="md" />
          </FieldRow>
          <FieldRow
            label="Reference premium on this size"
            hint="Black–Scholes at the assumed volatility, scaled to the collateral above. The order book sets the real price."
          >
            {/* Money coming in. The label already says what it is, so the green
                is reinforcing the sign rather than carrying it. */}
            <span
              className={cn(
                'tnum text-[15px]',
                premiumTotal !== null && premiumTotal > 0 && amountSats > 0n && 'text-positive',
              )}
            >
              {premiumTotal === null || amountSats === 0n
                ? '—'
                : formatUsd(usdToFixed(premiumTotal))}
            </span>
          </FieldRow>
          <FieldRow label="Time to expiry">
            <span className="tnum text-[15px]">{formatDuration(state.msToExpiry)}</span>
          </FieldRow>
          <FieldRow
            label="Upside capped above"
            hint="Settlement above the strike is paid out of your collateral. That is the trade."
            emphasis
          >
            {/* The cost side of the trade. Amber, because it is a ceiling the
                writer is accepting, not a loss they have taken.

                The distance from spot sits on its own line: in the narrow
                middle column the two ran together and wrapped mid-figure. */}
            <span className="block text-right">
              <span className="tnum text-warning text-[15px]">
                {formatUsd(series.strikeUsd)}
              </span>
              {upsideCapped !== null && (
                <span className="text-fg-subtle tnum mt-0.5 block text-[12px] whitespace-nowrap">
                  {formatPercent(upsideCapped, { sign: true })} from spot
                </span>
              )}
            </span>
          </FieldRow>
        </div>

        {error && <ErrorNotice error={error} onDismiss={() => setError(null)} />}

        {digest && (
          <div className="bg-positive-muted flex items-center gap-2 rounded-md border border-positive/25 p-3">
            <Check className="size-4 shrink-0 text-positive" />
            <div className="min-w-0 flex-1">
              <p className="text-fg text-[13px]">Call written. Your tokens are in your wallet.</p>
              <p className="text-fg-muted mt-0.5 text-[12px]">
                Next: list them on DeepBook to collect the premium.
              </p>
            </div>
            <AddressChip value={digest} href={suiTxUrl(digest)} lead={8} tail={6} />
          </div>
        )}

        <Button
          className="w-full"
          size="lg"
          onClick={submit}
          loading={isPending}
          disabled={!account || Boolean(blocked)}
          disabledReason={
            !account ? 'Connect your wallet first.' : (blocked ?? undefined)
          }
        >
          Write call
          <ArrowRight className="size-4" />
        </Button>
      </div>
    </Card>
  );
}
