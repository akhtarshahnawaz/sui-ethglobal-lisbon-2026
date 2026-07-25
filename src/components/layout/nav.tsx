'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ConnectButton, useCurrentAccount } from '@mysten/dapp-kit';
import { Bitcoin } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Amount } from '@/components/ui/amount';
import { Skeleton } from '@/components/ui/primitives';
import { useHbtcBalance } from '@/hooks/use-hashi';

const LINKS = [
  { href: '/', label: 'Bridge' },
  { href: '/earn', label: 'Earn' },
  { href: '/portfolio', label: 'Portfolio' },
] as const;

export function Nav() {
  const pathname = usePathname();
  const account = useCurrentAccount();
  const { data: balance, isLoading } = useHbtcBalance();

  return (
    <header className="border-line-subtle bg-canvas/80 sticky top-0 z-40 border-b backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center gap-6 px-4 sm:px-6">
        <Link href="/" aria-label="SatoshiFlow home" className="flex shrink-0 items-center gap-2">
          <span
            aria-hidden
            className="bg-accent-muted text-accent flex size-7 items-center justify-center rounded-md"
          >
            <Bitcoin className="size-4" />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">SatoshiFlow</span>
        </Link>

        <nav className="flex items-center gap-1">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors',
                pathname === link.href
                  ? 'bg-hover text-fg'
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
              <span className="text-fg-subtle text-[11px] tracking-wide uppercase">Balance</span>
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
