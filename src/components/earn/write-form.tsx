'use client';

import { useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { ArrowRight, Check } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import {
  AddressChip,
  Card,
  CardHeader,
  FieldRow,
  InfoHint,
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
import { coveredCallBreakEven } from '@/lib/pricing/black-scholes';
import { buildWriteCall } from '@/lib/sui/satoshiflow';
import { useExecuteTransaction } from '@/lib/sui/execute';

/**
 * Write a covered call.
 *
 * The summary below the input is the part that matters. A writer is selling
 * their upside, and the three numbers that describe what they just agreed to —
 * break-even, the cap, and how much upside is being given away at today's spot
 * — are shown before the button, not after the signature.
 */
export function WriteForm({
  definition,
  series,
  balanceSats,
  spotUsd,
  volatility,
  onVolatilityChange,
  nowMs,
  onWritten,
}: {
  definition: SeriesDefinition;
  series: OnChainSeries;
  balanceSats: bigint;
  spotUsd: bigint | null;
  volatility: number;
  onVolatilityChange: (value: number) => void;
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
  const breakEven = state.fairPremium === null ? null : coveredCallBreakEven(strike, state.fairPremium);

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
    <Card>
      <CardHeader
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
          <div className="border-line bg-well flex items-center rounded-md border px-3">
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
            <p className="mt-1.5 text-[12px] text-[--color-negative]">
              Enter an amount in hBTC, up to eight decimal places.
            </p>
          )}
          <p className="text-fg-subtle mt-1.5 text-[12px] leading-4">
            You will receive the same number of {definition.symbol} tokens — the vault is
            collateralised one for one.
          </p>
        </div>

        {/* Implied volatility is an input, and it is shown rather than buried. */}
        <div className="border-line-subtle border-t pt-4">
          <div className="flex items-baseline justify-between">
            <label htmlFor="write-iv" className="text-fg-muted flex items-center gap-1.5 text-[13px]">
              Volatility assumption
              <InfoHint>
                Annualised volatility fed into the Black–Scholes reference price. It changes the
                suggested premium only; it has no effect on the contract.
              </InfoHint>
            </label>
            <span className="tnum text-fg text-[13px]">{formatPercent(volatility, { dp: 0 })}</span>
          </div>
          <input
            id="write-iv"
            type="range"
            min={10}
            max={150}
            step={5}
            value={Math.round(volatility * 100)}
            onChange={(event) => onVolatilityChange(Number(event.target.value) / 100)}
            className="accent-accent mt-2 w-full"
          />
        </div>

        <div className="border-line-subtle border-t pt-2">
          <FieldRow label="Collateral locked">
            <Amount sats={amountSats} size="md" />
          </FieldRow>
          <FieldRow
            label="Suggested premium"
            hint="A Black–Scholes reference at the volatility above. The order book sets the real price."
          >
            <span className="tnum text-[15px]">
              {premiumTotal === null ? '—' : formatUsd(usdToFixed(premiumTotal))}
            </span>
          </FieldRow>
          <FieldRow label="Time to expiry">
            <span className="tnum text-[15px]">{formatDuration(state.msToExpiry)}</span>
          </FieldRow>
          <FieldRow
            label="Break-even"
            hint="Above this settlement price you would have done better simply holding the hBTC."
          >
            <span className="tnum text-[15px]">
              {breakEven === null ? '—' : formatUsd(usdToFixed(breakEven))}
            </span>
          </FieldRow>
          <FieldRow
            label="Upside capped above"
            hint="Settlement above the strike is paid out of your collateral. That is the trade."
            emphasis
          >
            <span className="tnum text-[15px]">
              {formatUsd(series.strikeUsd)}
              {upsideCapped !== null && (
                <span className="text-fg-subtle ml-1.5 text-[12px]">
                  {formatPercent(upsideCapped, { sign: true })} from spot
                </span>
              )}
            </span>
          </FieldRow>
        </div>

        {error && <ErrorNotice error={error} onDismiss={() => setError(null)} />}

        {digest && (
          <div className="border-line bg-surface-2 flex items-center gap-2 rounded-md border p-3">
            <Check className="size-4 shrink-0 text-[--color-positive]" />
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
