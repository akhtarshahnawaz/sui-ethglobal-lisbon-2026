'use client';

import { QRCodeSVG } from 'qrcode.react';
import { Bitcoin } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { CopyButton, InfoHint, Skeleton } from '@/components/ui/primitives';
import { useDepositAddress, useHashiConfig } from '@/hooks/use-hashi';
import { btcAddressUrl } from '@/lib/config';

/**
 * The Bitcoin-side panel: styled in Bitcoin orange throughout, so it is
 * unmistakably the "real BTC" half of the bridge. Everything downstream of the
 * mint renders neutral.
 *
 * The minimum and the confirmation count are shown ABOVE the address, before
 * the user can send anything. The deposit minimum is 30,000 sats — far above
 * the dust floor — and finding that out after broadcasting is a bad afternoon.
 */
export function DepositAddress() {
  const { data: address, isLoading, isError } = useDepositAddress();
  const { data: config } = useHashiConfig();

  return (
    <div className="border-[--color-btc]/20 bg-[--color-btc-muted] rounded-lg border p-5">
      <div className="mb-4 flex items-center gap-2">
        <Bitcoin className="size-4 text-[--color-btc]" />
        <h3 className="text-[15px] font-semibold text-[--color-btc]">Send signet BTC</h3>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 text-[13px]">
        <div>
          <div className="text-fg-muted mb-0.5 flex items-center gap-1">
            Minimum
            <InfoHint>
              Enforced by the Hashi protocol. A smaller deposit will be rejected on-chain and the
              Bitcoin will not be credited.
            </InfoHint>
          </div>
          {config ? (
            <Amount sats={config.bitcoinDepositMinimum} unit="BTC" size="sm" />
          ) : (
            <Skeleton className="h-4 w-24" />
          )}
        </div>
        <div>
          <div className="text-fg-muted mb-0.5">Confirmations</div>
          {config ? (
            <span className="tnum text-[15px]">
              {config.bitcoinConfirmationThreshold.toString()} blocks
            </span>
          ) : (
            <Skeleton className="h-4 w-16" />
          )}
        </div>
      </div>

      {isLoading && (
        <div className="flex flex-col items-center gap-3">
          <Skeleton className="size-[168px] rounded-lg" />
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {isError && (
        <p className="text-fg-muted py-6 text-center text-[13px]">
          Could not derive your deposit address. This needs the protocol&apos;s MPC key — retrying
          automatically.
        </p>
      )}

      {address && (
        <>
          <div className="mb-3 flex justify-center">
            <div className="rounded-lg bg-white p-3">
              <QRCodeSVG value={address.toUpperCase()} size={144} level="M" marginSize={0} />
            </div>
          </div>

          <div className="border-line bg-inset flex items-center gap-2 rounded-md border px-3 py-2">
            <code className="tnum text-fg min-w-0 flex-1 text-[12px] leading-4 break-all">
              {address}
            </code>
            <CopyButton value={address} label="Copy deposit address" />
          </div>

          <p className="text-fg-subtle mt-3 text-[12px] leading-4">
            This taproot address is derived from your Sui address and is yours alone — anything sent
            here is credited to your wallet automatically. It does not change.{' '}
            <a
              href={btcAddressUrl(address)}
              target="_blank"
              rel="noreferrer noopener"
              className="text-fg-muted hover:text-accent underline underline-offset-2"
            >
              View on mempool.space
            </a>
          </p>
        </>
      )}
    </div>
  );
}
