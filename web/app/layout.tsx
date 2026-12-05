import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ScanLine } from "lucide-react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Hookproof — Were you hooked?", template: "%s · Hookproof" },
  description: "Look up Uniswap v4 swaps on Base and see how they compare with a hookless replay.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col antialiased">
        <header className="border-b">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
            <Link href="/" className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight">
              <span className="grid size-8 place-items-center rounded-md bg-primary text-primary-foreground">
                <ScanLine className="size-4" aria-hidden="true" />
              </span>
              Hookproof
            </Link>
            <nav aria-label="Main" className="flex gap-4 text-sm font-medium sm:gap-7">
              <Link href="/" className="text-muted-foreground hover:text-foreground">Wallet lookup</Link>
              <Link href="/hooks" className="text-muted-foreground hover:text-foreground">Hooks</Link>
              <Link href="/swap" className="text-muted-foreground hover:text-foreground">Swap</Link>
            </nav>
          </div>
        </header>
        <main className="flex-1">{children}</main>
        <footer className="border-t">
          <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-5 py-5 text-sm text-muted-foreground sm:px-8">
            <span>Uniswap v4 on Base mainnet</span>
            <a className="inline-flex items-center gap-1.5 hover:text-foreground" href="https://basescan.org">
              BaseScan <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </div>
        </footer>
      </body>
    </html>
  );
}
