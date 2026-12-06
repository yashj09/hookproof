import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Host_Grotesk } from "next/font/google";
import Link from "next/link";
import { ThemeToggle, themeScript } from "@/components/theme-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import { numberFormat } from "@/lib/format";
import { webFeed } from "@/lib/web-feed";
import "./globals.css";

const sans = Host_Grotesk({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-host-grotesk", display: "swap" });
const mono = Atkinson_Hyperlegible_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-atkinson-mono", display: "swap", adjustFontFallback: false });

export const metadata: Metadata = {
  title: { default: "Hookproof: were you hooked?", template: "%s | Hookproof" },
  description: "Hookproof measures what a Uniswap v4 hook took from a swap, against a re-run of the same swap without the hook.",
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const navLink = "rounded-sm py-1 text-sm text-muted-foreground transition-colors hover:text-foreground";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { window, prescreenBlock } = webFeed;
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-dvh flex-col antialiased">
        <TooltipProvider delayDuration={250}>
          <a href="#main-content" className="sr-only focus:not-sr-only focus:self-start focus:px-4 focus:py-2">Skip to content</a>
          <header className="border-b">
            <div className="page flex h-14 items-center justify-between gap-4">
              <Link href="/" className="rounded-sm text-lg font-medium tracking-[-0.03em]">Hookproof</Link>
              <nav aria-label="Main" className="flex items-center gap-5 sm:gap-7">
                <Link href="/hooks" className={navLink}>Hooks</Link>
                <Link href="/demo" className={navLink}>Testnet demo</Link>
                <ThemeToggle />
              </nav>
            </div>
          </header>
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main>
          <footer className="border-t">
            <div className="page flex flex-col gap-3 py-8 text-sm text-muted-foreground sm:flex-row sm:items-start sm:justify-between sm:gap-10">
              <p className="max-w-xl">
                Hook cost is how much less a swap returned than a re-run of the same swap, at the same block and on the same pool, with the hook left out.
              </p>
              <div className="flex flex-col gap-1 sm:items-end sm:text-right">
                <p>
                  Base mainnet data to {dateFormat.format(new Date(window.toTime))}
                  {prescreenBlock !== null && <>, measured at block <span className="measured">{numberFormat.format(prescreenBlock)}</span></>}
                </p>
                <a className="link" href="https://github.com/yashj09/hookproof">Source on GitHub</a>
              </div>
            </div>
          </footer>
        </TooltipProvider>
      </body>
    </html>
  );
}
