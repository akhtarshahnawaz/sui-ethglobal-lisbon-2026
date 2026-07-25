import { TriangleAlert } from 'lucide-react';

/**
 * Permanent, non-dismissible. Hashi is pre-1.0 and testnet-only, and the
 * deposit addresses this app derives are real Bitcoin addresses — on signet.
 * Someone confusing that for mainnet would lose real coins, so the warning
 * stays on screen rather than living in a footer nobody reads.
 */
export function NetworkBanner() {
  return (
    <div className="border-warning/20 bg-warning-muted border-b">
      <div className="mx-auto flex w-full max-w-[1280px] items-center gap-2 px-4 py-1.5 sm:px-6">
        <TriangleAlert className="size-3.5 shrink-0 text-[--color-warning]" aria-hidden />
        <p className="text-[12px] leading-4 text-[--color-warning]">
          <span className="font-medium">Sui testnet · Bitcoin signet.</span>{' '}
          <span className="opacity-90">
            Test funds only — never send mainnet BTC to an address shown here.
          </span>
        </p>
      </div>
    </div>
  );
}
