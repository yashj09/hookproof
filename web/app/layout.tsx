import type { Metadata } from "next";
import { Atkinson_Hyperlegible_Mono, Host_Grotesk } from "next/font/google";
import Link from "next/link";
import { PageMotion } from "@/components/fx/page-motion";
import { ThemeToggle, themeScript } from "@/components/theme-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import { numberFormat } from "@/lib/format";
import { webFeed } from "@/lib/web-feed";
import "./globals.css";

const sans = Host_Grotesk({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-host-grotesk", display: "swap" });
const mono = Atkinson_Hyperlegible_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-atkinson-mono", display: "swap", adjustFontFallback: false });

export const metadata: Metadata = {
  title: { default: "Hookproof: were you hooked?", template: "%s | Hookproof" },
  description: "Hookproof measures what a Uniswap v4 hook took from a swap, against a re-run of the same swap without the hook.",
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const navLink = "rounded-md px-1.5 py-1.5 sm:px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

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
          <PageMotion />
          <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md">
            <div className="page flex h-14 items-center justify-between gap-2 sm:gap-4">
              <Link href="/" className="flex items-center gap-2 rounded-sm text-lg font-semibold tracking-[-0.03em]">
                <span aria-hidden="true" className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">
                  <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                    <path d="M10.5 2v8a3.5 3.5 0 0 1-7 0V8.5" />
                  </svg>
                </span>
                Hookproof
              </Link>
              <nav aria-label="Main" className="flex items-center gap-1 sm:gap-2">
                <Link href="/hooks" className={navLink}>Hooks</Link>
                <Link href="/agents" className={navLink}>Agents</Link>
                <Link href="/demo" className={navLink}><span className="sm:hidden">Demo</span><span className="hidden sm:inline">Testnet demo</span></Link>
                <ThemeToggle />
              </nav>
            </div>
          </header>
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">{children}</main>
          <footer className="border-t">
            <div className="page flex flex-col gap-2 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-10">
              <p className="max-w-xl">Hook cost: how much less a swap returned than its re-run without the hook, same block, same pool.</p>
              <p className="flex flex-wrap gap-x-4 gap-y-1 sm:justify-end">
                <span>
                  Base data to {dateFormat.format(new Date(window.toTime))}
                  {prescreenBlock !== null && <>, block <span className="measured">{numberFormat.format(prescreenBlock)}</span></>}
                </span>
                <a className="link text-foreground" href="https://github.com/yashj09/hookproof">GitHub</a>
              </p>
            </div>
          </footer>
        </TooltipProvider>
      </body>
    </html>
  );
}
