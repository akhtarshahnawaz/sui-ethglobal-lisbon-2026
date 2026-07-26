'use client';

/**
 * Create a series from the page.
 *
 * # On the admin check
 *
 * `NEXT_PUBLIC_ADMIN_ADDRESS` decides whether this renders. That is cosmetic
 * and nothing more: the `AdminCap` is what authorises `create_series` on chain,
 * it lives in one account, and a transaction from anyone else aborts whether or
 * not they can see this form. The environment variable saves a stranger from a
 * failed signature; it is not the security boundary and should never be
 * described as one.
 *
 * # On the strike
 *
 * Offered in standard deviations rather than percentages, because a percentage
 * is tenor-blind. Five percent out of the money is a routine week for Bitcoin
 * and a nine-sigma hour — which is how the original short-tenor series came to
 * be priced at exactly $0.00. One sigma is roughly half a percent at an hour
 * and seven percent at a week, and is worth something at both.
 */

import { useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Card, CardHeader, FieldRow, InfoHint } from '@/components/ui/primitives';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { formatUsd, usdToFixed } from '@/lib/format';
import { ADMIN_ADDRESS, type SeriesDefinition } from '@/lib/options/config';
import { blackScholes, timeToExpiryYears, YEAR_MS } from '@/lib/pricing/black-scholes';
import { MARKER_COUNT, buildCreateSeries, firstFreeMarker } from '@/lib/sui/satoshiflow';
import { useExecuteTransaction } from '@/lib/sui/execute';

const ADMIN_CAP_ID = process.env.NEXT_PUBLIC_SATOSHIFLOW_ADMIN_CAP ?? '';

const TENORS = [
  { label: '1 min', ms: 60_000 },
  { label: '5 min', ms: 5 * 60_000 },
  { label: '15 min', ms: 15 * 60_000 },
  { label: '1 hour', ms: 60 * 60_000 },
  { label: '1 day', ms: 24 * 60 * 60_000 },
  { label: '7 days', ms: 7 * 24 * 60 * 60_000 },
];

export function CreateSeriesForm({
  series,
  spotUsd,
  onCreated,
}: {
  series: readonly SeriesDefinition[];
  spotUsd: bigint | null;
  onCreated: () => void;
}) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { execute, isPending } = useExecuteTransaction();

  const [tenorMs, setTenorMs] = useState(5 * 60_000);
  const [sigmas, setSigmas] = useState(1);
  // A strike typed in dollars wins over the sigma slider. Sigmas are the right
  // default because they scale with the tenor, but "the round number just above
  // spot" is a thing a person wants to demo and cannot express in sigmas.
  const [strikeInput, setStrikeInput] = useState('');
  const [error, setError] = useState<NormalisedError | null>(null);

  const isAdmin =
    Boolean(account?.address) &&
    Boolean(ADMIN_ADDRESS) &&
    account!.address.toLowerCase() === ADMIN_ADDRESS.toLowerCase();

  const marker = useMemo(() => firstFreeMarker(series), [series]);

  const typedStrike = Number(strikeInput.replace(/[,\s$]/g, ''));
  const usingTypedStrike = strikeInput.trim() !== '' && Number.isFinite(typedStrike) && typedStrike > 0;

  const { strikeUsd, premium } = useMemo(() => {
    if (spotUsd === null || spotUsd <= 0n) return { strikeUsd: null, premium: null };
    const spot = Number(spotUsd) / 100;
    const years = tenorMs / YEAR_MS;
    const strike = usingTypedStrike ? typedStrike : spot * Math.exp(sigmas * 0.5 * Math.sqrt(years));
    const quote = blackScholes({
      spot,
      strike,
      timeYears: timeToExpiryYears(Date.now() + tenorMs, Date.now()),
      volatility: 0.5,
    });
    return { strikeUsd: strike, premium: quote.call };
  }, [spotUsd, tenorMs, sigmas, usingTypedStrike, typedStrike]);

  if (!isAdmin) return null;

  async function submit() {
    if (!marker || strikeUsd === null || isPending) return;
    setError(null);
    try {
      const tx = buildCreateSeries({
        marker,
        symbol: `sfCALL-${marker}`,
        strikeUsd: usdToFixed(strikeUsd),
        expiryMs: Date.now() + tenorMs,
        adminCapId: ADMIN_CAP_ID,
      });
      await execute(tx);
      // The registry query is what the whole page hangs off, so invalidate it
      // rather than only the series list — a new series is a new entry, not a
      // change to an existing one.
      void queryClient.invalidateQueries({ queryKey: ['satoshiflow'] });
      onCreated();
    } catch (caught) {
      setError(normaliseError(caught));
    }
  }

  return (
    <Card>
      <CardHeader
        icon={<Wrench className="size-4" />}
        tone="warning"
        title="Create a series"
        description="Admin only. Mints a new option coin type and opens a series against it, in one transaction."
      />

      <div className="space-y-4 px-5 py-5">
        <div>
          <p className="text-fg-muted mb-1.5 text-[13px] font-medium">Expires in</p>
          <div className="flex flex-wrap gap-1.5">
            {TENORS.map((tenor) => (
              <button
                key={tenor.label}
                type="button"
                onClick={() => setTenorMs(tenor.ms)}
                className={
                  tenorMs === tenor.ms
                    ? 'border-accent bg-accent-muted text-fg rounded-md border px-2.5 py-1.5 text-[13px]'
                    : 'border-line bg-surface-2 text-fg-muted hover:bg-hover rounded-md border px-2.5 py-1.5 text-[13px]'
                }
              >
                {tenor.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-fg-muted flex items-center gap-1.5 text-[13px] font-medium">
              Strike distance
              <InfoHint>
                How far out of the money, measured in standard deviations of the expected move
                rather than in percent. One sigma is about half a percent over an hour and seven
                percent over a week — a fixed percentage would make the short tenors worthless.
              </InfoHint>
            </p>
            <span className="tnum text-fg text-[13px]">{sigmas.toFixed(1)}σ</span>
          </div>
          <input
            type="range"
            min={5}
            max={30}
            step={1}
            value={Math.round(sigmas * 10)}
            onChange={(event) => setSigmas(Number(event.target.value) / 10)}
            disabled={usingTypedStrike}
            className="accent-accent mt-2 w-full disabled:opacity-40"
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <label htmlFor="strike-override" className="text-fg-muted text-[13px] font-medium">
              Or set the strike directly
            </label>
            {usingTypedStrike && (
              <button
                type="button"
                onClick={() => setStrikeInput('')}
                className="text-accent hover:text-accent-hover text-[12px] font-medium"
              >
                Back to sigmas
              </button>
            )}
          </div>
          <div className="border-line bg-well flex items-center rounded-md border px-3">
            <span className="text-fg-muted mr-2 text-[13px]">$</span>
            <input
              id="strike-override"
              inputMode="decimal"
              autoComplete="off"
              placeholder={spotUsd ? (Number(spotUsd) / 100).toFixed(0) : '0'}
              value={strikeInput}
              onChange={(event) => setStrikeInput(event.target.value)}
              className="tnum text-fg placeholder:text-fg-subtle h-10 min-w-0 flex-1 bg-transparent text-right text-[15px] outline-none"
            />
          </div>
          <p className="text-fg-subtle mt-1.5 text-[12px] leading-4">
            {usingTypedStrike
              ? 'Using the strike above. The sigma slider is ignored while this is set.'
              : 'Leave empty to place the strike from the sigma slider.'}
          </p>
        </div>

        <div className="border-line-subtle border-t pt-2">
          <FieldRow label="Marker">
            <span className="tnum text-[15px]">
              {marker ? `SF_${marker}` : `all ${MARKER_COUNT} in use`}
            </span>
          </FieldRow>
          <FieldRow label={usingTypedStrike ? 'Strike (set directly)' : 'Strike'}>
            <span className="tnum text-[15px]">
              {strikeUsd === null ? '—' : formatUsd(usdToFixed(strikeUsd))}
            </span>
          </FieldRow>
          <FieldRow
            label="Reference premium"
            hint="Black–Scholes at 50% volatility, per 1 hBTC. Sanity check: if this is near zero the strike is too far out for the tenor."
          >
            <span className="tnum text-[15px]">
              {premium === null ? '—' : formatUsd(usdToFixed(premium))}
            </span>
          </FieldRow>
        </div>

        {error && <ErrorNotice error={error} onDismiss={() => setError(null)} />}

        <Button
          className="w-full"
          onClick={submit}
          loading={isPending}
          disabled={!marker || strikeUsd === null || !ADMIN_CAP_ID}
          disabledReason={
            !ADMIN_CAP_ID
              ? 'NEXT_PUBLIC_SATOSHIFLOW_ADMIN_CAP is not set.'
              : !marker
                ? 'Every marker is backing a live series. Re-arm a settled one instead.'
                : strikeUsd === null
                  ? 'The price feed has no observation yet, so there is no spot to place a strike against.'
                  : undefined
          }
        >
          <Plus className="size-4" />
          Create series
        </Button>
      </div>
    </Card>
  );
}
