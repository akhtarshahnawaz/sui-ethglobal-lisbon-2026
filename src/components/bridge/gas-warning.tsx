'use client';

import { Fuel } from 'lucide-react';
import { SuiAmount } from '@/components/ui/amount';
import { useSuiBalance } from '@/hooks/use-hashi';

/**
 * Gas is paid in SUI, but everything the user is thinking about is denominated
 * in Bitcoin. Someone can hold plenty of hBTC and still be unable to move it,
 * which is a genuinely confusing state — so we warn before they hit it rather
 * than letting a transaction fail at signing time.
 *
 * The threshold is set above the observed deposit/withdrawal gas estimate with
 * headroom, so the warning fires before the failure, not alongside it.
 */
const LOW_GAS_THRESHOLD_MIST = 50_000_000n; // 0.05 SUI

export function GasWarning() {
  const { data: balance } = useSuiBalance();
  // Only assert on a real reading — absence of data is not evidence of low gas.
  if (balance === undefined || balance >= LOW_GAS_THRESHOLD_MIST) return null;

  return (
    <div className="border-warning/25 bg-warning-muted rounded-lg border p-4">
      <div className="mb-1.5 flex items-center gap-2">
        <Fuel className="size-3.5 text-[--color-warning]" />
        <span className="text-[13px] font-medium text-[--color-warning]">Low SUI for gas</span>
      </div>
      <p className="text-fg-muted text-[12px] leading-4">
        You hold <SuiAmount mist={balance} size="sm" />. Bridge transactions are paid for in SUI, not
        Bitcoin, so you will need a little more before you can deposit or withdraw.
      </p>
      <a
        href="https://faucet.sui.io/"
        target="_blank"
        rel="noreferrer noopener"
        className="mt-2 inline-block text-[12px] font-medium text-[--color-warning] underline underline-offset-2"
      >
        Get testnet SUI
      </a>
    </div>
  );
}
