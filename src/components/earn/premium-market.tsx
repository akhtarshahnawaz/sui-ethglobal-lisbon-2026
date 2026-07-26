'use client';

import { useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpenText, Wallet2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Card, CardHeader, InfoHint, StatusPill } from '@/components/ui/primitives';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import {
  SATS_PER_BTC,
  fixedToUsd,
  formatUsd,
  usdToFixed,
} from '@/lib/format';
import type { SeriesDefinition } from '@/lib/options/config';
import type { OnChainSeries } from '@/lib/options/series';
import { impliedVolatility, timeToExpiryYears } from '@/lib/pricing/black-scholes';
import { useExecuteTransaction } from '@/lib/sui/execute';
import {
  buildCancelAll,
  buildCreateBalanceManager,
  buildDeposit,
  buildLimitOrder,
  buildWithdrawSettled,
  useBalanceManager,
  useDeepbook,
  useOpenOrders,
  useOrderBook,
  usePoolExists,
} from '@/hooks/use-deepbook';
import { ImpliedVolLine, OrderBook } from './order-book';

/**
 * The premium market: a real DeepBook order book for the option token, and the
 * controls to sell into it.
 *
 * This is where the phase's claim is either true or not. The premium is not a
 * number this app invents; it is whatever a counterparty pays for the token on
 * a central limit order book.
 */
export function PremiumMarket({
  definition,
  series,
  optionBalanceSats,
  spotUsd,
  nowMs,
}: {
  definition: SeriesDefinition;
  series: OnChainSeries;
  optionBalanceSats: bigint;
  spotUsd: bigint | null;
  nowMs: number;
}) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { execute, isPending } = useExecuteTransaction();
  const client = useDeepbook();
  const { data: managerId, isLoading: managerLoading } = useBalanceManager();
  const poolExists = usePoolExists(definition.poolKey);
  const { data: book, isLoading: bookLoading } = useOrderBook(
    poolExists ? definition.poolKey : null,
  );
  const { data: openOrders } = useOpenOrders(poolExists ? definition.poolKey : null);

  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const [error, setError] = useState<NormalisedError | null>(null);

  const impliedVol = useMemo(() => {
    if (!book?.mid || !spotUsd) return null;
    return impliedVolatility({
      premium: book.mid,
      spot: fixedToUsd(spotUsd),
      strike: fixedToUsd(series.strikeUsd),
      timeYears: timeToExpiryYears(series.expiryMs, nowMs),
    });
  }, [book?.mid, spotUsd, series.strikeUsd, series.expiryMs, nowMs]);

  async function run(build: () => ReturnType<typeof buildCancelAll>) {
    setError(null);
    try {
      await execute(build());
      await queryClient.invalidateQueries({ queryKey: ['deepbook'] });
    } catch (caught) {
      setError(normaliseError(caught));
    }
  }

  if (!poolExists) {
    return (
      <Card tone="muted">
        <CardHeader
          icon={<BookOpenText className="size-4" />}
          tone="neutral"
          title="Premium market"
          description={`${definition.symbol} / DBUSDC on DeepBook`}
        />
        <div className="px-5 py-10 text-center">
          <p className="text-fg text-[13px] font-medium">No order book for this series yet</p>
          <p className="text-fg-muted mx-auto mt-1 max-w-sm text-[12px] leading-5">
            Creating a DeepBook pool costs 500 DEEP. Run{' '}
            <span className="tnum text-fg-muted">scripts/create-pool.mjs --marker {definition.key}</span>{' '}
            once the operator account holds 500 DEEP, and the pool records itself in the registry.
            Nothing needs to go in <span className="tnum text-fg-muted">.env.local</span>.
          </p>
        </div>
      </Card>
    );
  }

  const tokensHeld = Number(optionBalanceSats) / Number(SATS_PER_BTC);

  return (
    <Card>
      <CardHeader
        icon={<BookOpenText className="size-4" />}
        tone="positive"
        title="Premium market"
        description={`${definition.symbol} / DBUSDC on DeepBook`}
        action={
          book?.mid ? (
            <StatusPill tone="active" pulse>
              Live
            </StatusPill>
          ) : (
            <StatusPill tone="neutral">Thin</StatusPill>
          )
        }
      />

      <OrderBook book={book} isLoading={bookLoading} />
      <ImpliedVolLine impliedVol={impliedVol} />

      {/* BalanceManager onboarding. DeepBook's steepest cliff, given its own
          step rather than an error message after a failed order. */}
      {!managerLoading && !managerId ? (
        <div className="border-line-subtle border-t px-5 py-4">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="bg-accent-muted text-accent mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md"
            >
              <Wallet2 className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-fg text-[13px] font-medium">
                Create a BalanceManager
                <InfoHint>
                  DeepBook holds trading balances in a shared BalanceManager object rather than in
                  your wallet. You need one before you can place an order; it is created once and
                  reused across every pool.
                </InfoHint>
              </p>
              <p className="text-fg-muted mt-1 text-[12px] leading-5">
                One transaction, one time. Funds stay yours — you can withdraw from it whenever you
                like.
              </p>
              <Button
                size="sm"
                className="mt-3"
                loading={isPending}
                disabled={!account || !client}
                disabledReason={!account ? 'Connect your wallet first.' : undefined}
                onClick={() => run(() => buildCreateBalanceManager(client!))}
              >
                Create BalanceManager
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="border-line-subtle space-y-3 border-t px-5 py-4">
          <div className="flex items-baseline justify-between">
            <p className="text-fg text-[13px] font-medium">Sell premium</p>
            <button
              type="button"
              className="text-accent hover:text-accent-hover text-[12px] font-medium"
              onClick={() => setSize(tokensHeld.toFixed(6))}
            >
              Max {tokensHeld.toFixed(6)} {definition.symbol}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="ask-price"
                className="text-fg-muted mb-1 block text-[12px] font-medium"
              >
                Price (DBUSDC)
              </label>
              <input
                id="ask-price"
                inputMode="decimal"
                placeholder="0.00"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                className="tnum border-line bg-well text-fg placeholder:text-fg-subtle h-10 w-full rounded-md border px-3 text-right text-[14px] outline-none"
              />
            </div>
            <div>
              <label htmlFor="ask-size" className="text-fg-muted mb-1 block text-[12px] font-medium">
                Size ({definition.symbol})
              </label>
              <input
                id="ask-size"
                inputMode="decimal"
                placeholder="0.000000"
                value={size}
                onChange={(event) => setSize(event.target.value)}
                className="tnum border-line bg-well text-fg placeholder:text-fg-subtle h-10 w-full rounded-md border px-3 text-right text-[14px] outline-none"
              />
            </div>
          </div>

          <p className="text-fg-subtle text-[12px] leading-4">
            Proceeds land in your BalanceManager, not your wallet. Withdraw them with the button
            below once the order fills.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={isPending}
              disabled={!client || !(Number(price) > 0) || !(Number(size) > 0)}
              disabledReason={
                !client
                  ? 'Connect your wallet first.'
                  : 'Enter a price and a size above zero.'
              }
              onClick={() =>
                run(() =>
                  buildLimitOrder(client!, {
                    poolKey: definition.poolKey,
                    price: Number(price),
                    quantity: Number(size),
                    isBid: false,
                  }),
                )
              }
            >
              Place ask
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isPending}
              disabled={!client || !(Number(size) > 0)}
              disabledReason="Enter the size to move into the BalanceManager."
              onClick={() =>
                run(() =>
                  buildDeposit(
                    client!,
                    definition.poolKey.replace('_DBUSDC', ''),
                    Number(size),
                  ),
                )
              }
            >
              Deposit tokens
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isPending}
              disabled={!client}
              onClick={() => run(() => buildWithdrawSettled(client!, definition.poolKey))}
            >
              Collect fills
            </Button>
          </div>

          {openOrders && openOrders.length > 0 && (
            <div className="border-line-subtle border-t pt-3">
              <div className="flex items-center justify-between">
                <p className="text-fg-muted text-[12px] font-medium">
                  Your open orders ({openOrders.length})
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={isPending}
                  disabled={!client}
                  onClick={() => run(() => buildCancelAll(client!, definition.poolKey))}
                >
                  <X className="size-3.5" />
                  Cancel all
                </Button>
              </div>
              <ul className="mt-2 space-y-1">
                {openOrders.map((order) => {
                  const quantity = Number(order.quantity);
                  const filled = Number(order.filled_quantity);
                  return (
                    <li
                      key={order.order_id}
                      className="text-fg-muted flex items-center justify-between text-[12px]"
                    >
                      <span className="tnum">{order.order_id.slice(0, 10)}…</span>
                      <span className="tnum">
                        {filled > 0 && (
                          <span className="text-positive">
                            {((filled / quantity) * 100).toFixed(0)}% filled ·{' '}
                          </span>
                        )}
                        {quantity.toString()}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="px-5 pb-4">
          <ErrorNotice error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      <p className="border-line-subtle text-fg-subtle border-t px-5 py-3 text-[12px] leading-4">
        There is no organic option flow on testnet. Any two-sided book you see here was seeded from
        a second wallet by <span className="tnum text-fg-muted">scripts/seed-orderbook.mjs</span>.
        The matching, the fills and the settlement are real; the counterparty is us.
      </p>

      {book?.mid !== null && book?.mid !== undefined && (
        <p className="sr-only" aria-live="polite">
          Mid price {formatUsd(usdToFixed(book.mid))}
        </p>
      )}
    </Card>
  );
}
