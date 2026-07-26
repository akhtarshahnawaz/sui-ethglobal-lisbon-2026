'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ConnectButton, useCurrentAccount } from '@mysten/dapp-kit';
import { Bitcoin } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Amount } from '@/components/ui/amount';
import { Skeleton } from '@/components/ui/primitives';
import { useHbtcBalance } from '@/hooks/use-hashi';

/**
 * Earn first: it is what the product is for. The bridge is how you get the
 * collateral there, which makes it a step rather than the destination — it
 * stays reachable from the logo, and from every "bridge more Bitcoin" link.
 */
const LINKS = [
  { href: '/earn', label: 'Earn' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/', label: 'Bridge' },
] as const;

export function Nav() {
  const pathname = usePathname();
  const account = useCurrentAccount();
  const { data: balance, isLoading } = useHbtcBalance();

  return (
    <header className="border-line-subtle bg-canvas/80 sticky top-0 z-40 border-b backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center gap-6 px-4 sm:px-6">
        <Link href="/" aria-label="SatoshiFlow home" className="flex shrink-0 items-center gap-2.5">
          {/* Orange into blue: the mark is the product statement — Bitcoin
              crossing to Sui — and the one place the two brand colours are
              allowed to touch. */}
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-md bg-gradient-to-br from-btc to-accent text-fg-inverse shadow-[0_2px_10px_-2px_rgb(247_147_26/0.5)]"
          >
            <Bitcoin className="size-4" strokeWidth={2.5} />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">
            Satoshi<span className="text-accent">Flow</span>
          </span>
        </Link>

        <nav className="flex items-center gap-1">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname === link.href ? 'page' : undefined}
              className={cn(
                'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors',
                pathname === link.href
                  ? 'bg-accent-muted text-accent'
                  : 'text-fg-muted hover:text-fg hover:bg-hover',
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          {account && (
            <div className="border-line bg-surface hidden h-9 items-center gap-2 rounded-md border px-3 sm:flex">
              <span className="eyebrow text-accent/80">Balance</span>
              {isLoading ? (
                <Skeleton className="h-4 w-24" />
              ) : (
                <Amount sats={balance?.totalBalance ?? 0n} size="sm" />
              )}
            </div>
          )}
          <ConnectButton connectText="Connect wallet" />
        </div>
      </div>
    </header>
  );
}
