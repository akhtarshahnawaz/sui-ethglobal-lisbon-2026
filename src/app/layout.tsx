import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { Providers } from './providers';
import { Nav } from '@/components/layout/nav';
import { NetworkBanner } from '@/components/layout/network-banner';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono-stack',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'SatoshiFlow — Bitcoin, working on Sui',
  description:
    'Bridge native Bitcoin to Sui with Hashi, then put it to work. Built at ETHGlobal Lisbon 2026.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="min-h-screen antialiased">
        <Providers>
          <NetworkBanner />
          <Nav />
          <main className="mx-auto w-full max-w-[1280px] px-4 pb-24 sm:px-6">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
