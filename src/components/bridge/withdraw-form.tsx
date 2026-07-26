'use client';

import { useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUpFromLine } from 'lucide-react';
import { Amount, SuiAmount, UnknownAmount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, FieldRow, InfoHint, Skeleton } from '@/components/ui/primitives';
import { ErrorNotice } from '@/components/ui/error-notice';
import { ADDRESS_KIND_LABEL, checkBitcoinAddress } from '@/lib/bitcoin/address';
import { formatSats, tryParseHbtc } from '@/lib/format';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { suiClient } from '@/lib/sui/client';
import { useExecuteTransaction } from '@/lib/sui/execute';
import { trackOperation } from '@/lib/tracked';
import { useHashiConfig, useHbtcBalance, useWithdrawalFees } from '@/hooks/use-hashi';

export function WithdrawForm({ onSubmitted }: { onSubmitted: (digest: string) => void }) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { data: balance } = useHbtcBalance();
  const { data: config } = useHashiConfig();
  const { data: fees, isLoading: feesLoading } = useWithdrawalFees();
  const { execute } = useExecuteTransaction();

  const [amountInput, setAmountInput] = useState('');
  const [addressInput, setAddressInput] = useState('');
  const [touchedAddress, setTouchedAddress] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<NormalisedError | null>(null);

  const amountSats = tryParseHbtc(amountInput);
  const addressCheck = useMemo(() => checkBitcoinAddress(addressInput), [addressInput]);

  const available = balance?.totalBalance ?? 0n;
  const minimum = config?.bitcoinWithdrawalMinimum ?? 0n;
  const networkFee = fees?.worstCaseNetworkFeeSats ?? 0n;

  /**
   * What actually lands in the destination wallet.
   *
   * This is the emphasised figure, not the amount typed, because the worst-case
   * network fee (29,454 sats) sits just under the protocol minimum (30,000).
   * Withdraw the minimum and you receive 546 sats — the dust floor. Anyone who
   * only reads the amount they entered is going to be badly surprised.
   */
  const netReceived = amountSats !== null ? amountSats - networkFee : null;

  const amountError =
    amountInput.trim() === ''
      ? null
      : amountSats === null
        ? 'Enter a valid amount'
        : amountSats > available
          ? `You have ${formatSats(available)} hBTC`
          : amountSats < minimum
            ? `Minimum withdrawal is ${formatSats(minimum)} hBTC`
            : null;

  const addressError = touchedAddress && addressInput !== '' ? addressCheck.error : null;

  const blocked = !account
    ? 'Connect your wallet first.'
    : config?.paused
      ? 'The Hashi protocol is currently paused.'
      : amountSats === null
        ? 'Enter an amount to withdraw.'
        : amountError
          ? amountError
          : !addressCheck.ok
            ? 'Enter a valid signet Bitcoin address.'
            : null;

  function setMax() {
    // hBTC is not the gas token, so the full balance is withdrawable. Gas is
    // paid in SUI and is checked separately.
    setAmountInput(formatSats(available));
  }

  async function submit() {
    if (!account || amountSats === null || !addressCheck.program) return;
    setFailure(null);
    setSubmitting(true);
    try {
      const transaction = suiClient.hashi.tx.requestWithdrawal({
        amount: amountSats,
        bitcoinAddress: addressCheck.program,
      });

      const result = await execute(transaction);

      trackOperation(account.address, {
        kind: 'withdrawal',
        suiDigest: result.digest,
        requestId: null,
        bitcoinAddress: addressInput.trim(),
        amountSats: amountSats.toString(),
        startedAt: Date.now(),
      });

      void queryClient.invalidateQueries({ queryKey: ['hashi', 'balance'] });
      void queryClient.invalidateQueries({ queryKey: ['hashi', 'history'] });
      setAmountInput('');
      setAddressInput('');
      setTouchedAddress(false);
      onSubmitted(result.digest);
    } catch (error) {
      setFailure(normaliseError(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card tone="primary">
      <CardHeader
        icon={<ArrowUpFromLine className="size-4" />}
        tone="btc"
        title="Withdraw to Bitcoin"
        description="Burns hBTC and queues a native BTC payout from the committee"
      />

      <div className="space-y-4 px-5 py-5">
        {/* Amount */}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <label htmlFor="wd-amount" className="text-fg-muted text-[13px] font-medium">
              Amount
            </label>
            <button
              type="button"
              onClick={setMax}
              className="text-accent hover:text-accent-hover text-[12px] font-medium"
            >
              Max <Amount sats={available} unit={null} size="sm" className="text-inherit" />
            </button>
          </div>
          <div
            className={`border-line bg-well flex items-center rounded-md border px-3 focus-within:border-accent ${
              amountError ? 'border-negative' : ''
            }`}
          >
            <input
              id="wd-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00000000"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="tnum text-fg placeholder:text-fg-subtle h-11 min-w-0 flex-1 bg-transparent text-right text-[17px] outline-none"
            />
            <span className="text-fg-muted ml-2 text-[13px] font-medium">hBTC</span>
          </div>
          {amountError && (
            <p className="mt-1.5 text-[12px] text-negative">{amountError}</p>
          )}
        </div>

        <div className="flex justify-center">
          <span className="border-line bg-surface-2 text-fg-subtle flex size-7 items-center justify-center rounded-full border">
            <ArrowDown className="size-3.5" />
          </span>
        </div>

        {/* Destination */}
        <div>
          <label htmlFor="wd-address" className="text-fg-muted mb-1.5 block text-[13px] font-medium">
            Destination Bitcoin address
          </label>
          <div
            className={`border-line bg-well flex items-center rounded-md border px-3 focus-within:border-accent ${
              addressError ? 'border-negative' : ''
            }`}
          >
            <input
              id="wd-address"
              autoComplete="off"
              spellCheck={false}
              placeholder="tb1q… or tb1p…"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              onBlur={() => setTouchedAddress(true)}
              className="tnum text-fg placeholder:text-fg-subtle h-11 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            {addressCheck.ok && (
              <span className="text-fg-subtle ml-2 shrink-0 text-[11px] whitespace-nowrap">
                {ADDRESS_KIND_LABEL[addressCheck.kind]}
              </span>
            )}
          </div>
          {addressError ? (
            <p className="mt-1.5 text-[12px] text-negative">{addressError}</p>
          ) : (
            <p className="text-fg-subtle mt-1.5 text-[12px] leading-4">
              Must be a <span className="text-fg-muted">signet</span> address. Signet and testnet3
              share the same prefix, so a testnet3 address will pass this check and the coins will
              never arrive.
            </p>
          )}
        </div>

        {/* Fees */}
        <div className="border-line-subtle border-t pt-2">
          <FieldRow
            label="Worst-case network fee"
            hint="The maximum the committee may deduct for the Bitcoin transaction. The actual fee is usually lower, and the difference is returned."
          >
            {feesLoading ? (
              <Skeleton className="h-4 w-24" />
            ) : (
              <Amount sats={networkFee} unit="BTC" size="sm" />
            )}
          </FieldRow>
          <FieldRow label="Sui gas">
            {fees ? <SuiAmount mist={fees.gasEstimateMist} size="sm" /> : <UnknownAmount size="sm" />}
          </FieldRow>
          <FieldRow label="You receive at least" emphasis>
            {netReceived !== null ? (
              netReceived > 0n ? (
                <Amount sats={netReceived} unit="BTC" />
              ) : (
                <span className="text-[13px] text-negative">Nothing after fees</span>
              )
            ) : (
              <UnknownAmount />
            )}
          </FieldRow>
          {netReceived !== null && netReceived > 0n && amountSats !== null && (
            <p className="text-fg-subtle mt-1 text-[12px] leading-4">
              The worst-case fee is {formatSats(networkFee, { trim: true })} BTC against a{' '}
              {formatSats(minimum, { trim: true })} BTC minimum — withdrawing near the minimum
              leaves very little. <InfoHint>Any unused fee is returned to you on settlement.</InfoHint>
            </p>
          )}
        </div>

        {failure && <ErrorNotice error={failure} onDismiss={() => setFailure(null)} />}

        <Button
          className="w-full"
          size="lg"
          onClick={submit}
          loading={submitting}
          disabled={Boolean(blocked)}
          disabledReason={blocked ?? undefined}
        >
          Withdraw to Bitcoin
        </Button>
      </div>
    </Card>
  );
}
