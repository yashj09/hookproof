import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, ScanLine } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Hookproof — Were you hooked?", template: "%s · Hookproof" },
  description: "Look up Uniswap v4 swaps on Base and see how they compare with a hookless replay.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col antialiased">
        <TooltipProvider delayDuration={250}>
          <a href="#main-content" className="sr-only focus:not-sr-only focus:self-start focus:px-4 focus:py-2">Skip to content</a>
          <header>
            <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 sm:px-8">
              <Link href="/" className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight">
                <span className="grid size-8 place-items-center rounded-md bg-primary text-primary-foreground">
                  <ScanLine className="size-4" aria-hidden="true" />
                </span>
                Hookproof
              </Link>
              <nav aria-label="Main" className="flex flex-wrap gap-x-3 gap-y-2 text-sm font-medium sm:gap-x-7">
                <Link href="/" className="text-muted-foreground hover:text-foreground">Wallet<span className="hidden sm:inline"> lookup</span></Link>
                <Link href="/hooks" className="text-muted-foreground hover:text-foreground">Hooks</Link>
                <Link href="/swap" className="text-muted-foreground hover:text-foreground">Swap</Link>
              </nav>
            </div>
          </header>
          <Separator />
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1">{children}</main>
          <Separator />
          <footer>
            <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 px-5 py-5 text-sm text-muted-foreground sm:px-8">
              <span>Uniswap v4 on Base mainnet</span>
              <a className="inline-flex items-center gap-1.5 hover:text-foreground" href="https://basescan.org">
                BaseScan <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </footer>
        </TooltipProvider>
      </body>
    </html>
  );
}
