import Link from "next/link";
import { ArrowRight, Layers3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { numberFormat } from "@/lib/format";
import { hookedPools, poolTokens, routedFlow, routerMatchesHookless, takeOverOnePercent, webFeed } from "@/lib/web-feed";
import scanSummary from "@/data/scan-summary.json";
import { WalletForm } from "./wallet-form";

const percentFormat = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

const steps = [
  {
    title: "Find hooks routers use",
    description: "The Hookproof agent probes hooks in Base pools where routers already send other people’s swaps.",
  },
  {
    title: "Measure the difference",
    description: "One Base transaction compares the hook’s swap with an exact hookless re-run from the same pool state.",
  },
  {
    title: "Check swaps and set a limit",
    description: "Anyone can look up their own swaps above or use CheckedSwap to set a take limit on a new swap.",
  },
];

function BaseFindings() {
  const hookedSwaps = scanSummary.routerSwaps + scanSummary.settlerSwaps + scanSummary.otherSwaps;
  const topPools = hookedPools.slice(0, 40);
  const routerOnly = topPools.filter((pool) => pool.prescreen?.outcome === "router only");
  const matched = routerOnly.filter(routerMatchesHookless).length;
  const takes = topPools.map((pool) => ({ pool, take: takeOverOnePercent(pool) })).filter(({ take }) => take > 0);
  const largest = takes.toSorted((a, b) => b.take - a.take)[0];

  return (
    <section aria-labelledby="base-findings" className="mx-auto max-w-6xl px-5 pb-14 sm:px-8">
      <h2 id="base-findings" className="text-2xl font-semibold tracking-tight">What we found on Base</h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle><h3>Hooked pools with routed flow</h3></CardTitle>
            <p className="text-3xl font-semibold tracking-tight tabular-nums">{numberFormat.format(scanSummary.routedPools)}</p>
          </CardHeader>
          <CardContent className="leading-relaxed text-muted-foreground">
            Of {numberFormat.format(scanSummary.hookedPools)} hooked pools with swaps over {scanSummary.windowDays} days, these received swaps sent by UniversalRouter or 0x Settler.
            UniversalRouter sent {percentFormat.format(scanSummary.routerSwaps / hookedSwaps)} of the {numberFormat.format(hookedSwaps)} swaps into hooked pools.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle><h3>Accepted only UniversalRouter</h3></CardTitle>
            <p className="text-3xl font-semibold tracking-tight tabular-nums">{routerOnly.length} of {topPools.length}</p>
          </CardHeader>
          <CardContent className="leading-relaxed text-muted-foreground">
            Among the top pools by routed flow.
            {matched > 0 && (matched === routerOnly.length
              ? " Every completed UniversalRouter path in these pools returned exactly the hookless output."
              : ` In ${matched} of these pools, every completed UniversalRouter path returned exactly the hookless output.`)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle><h3>Returned over 1% less</h3></CardTitle>
            <p className="text-3xl font-semibold tracking-tight tabular-nums">{takes.length} of {topPools.length}</p>
          </CardHeader>
          <CardContent className="leading-relaxed text-muted-foreground">
            Among the top pools, compared with an exact hookless re-run.
            {largest && (
              <> The largest gap was {percentFormat.format(largest.take)} in{" "}
                <Link href={`/hook/${largest.pool.key.hooks}#pool-${largest.pool.poolId}`} className="font-medium text-primary hover:underline">
                  {poolTokens(largest.pool).join(" / ")}
                </Link>.
              </>
            )}
          </CardContent>
        </Card>
      </div>
      {webFeed.prescreenBlock !== null && (
        <p className="mt-4 text-sm text-muted-foreground">
          Read-only measurements at Base block {numberFormat.format(webFeed.prescreenBlock)}. Reproduce with the{" "}
          <a href="https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast" className="text-primary hover:underline">cast commands in the repository</a>.
        </p>
      )}
    </section>
  );
}

export default function Home() {
  return (
    <div className="relative isolate">
      <div className="hero-grid pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem]" aria-hidden="true" />
      <section className="mx-auto max-w-6xl px-5 py-18 sm:px-8 sm:py-26">
        <Badge variant="secondary" className="mb-6 gap-1.5 text-muted-foreground">
          <Layers3 aria-hidden="true" /> Base mainnet
        </Badge>
        <h1 className="max-w-3xl text-5xl font-semibold tracking-tight sm:text-7xl">Were you hooked?</h1>
        <p className="mt-5 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
          Uniswap v4 hooks can change what a swap pays. Hookproof compares swap outputs with an exact hookless re-run.
        </p>
        <Card className="mt-9 max-w-2xl py-5 shadow-sm">
          <CardContent><WalletForm /></CardContent>
        </Card>
        <Link href="/hooks" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          Explore the hook leaderboard <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
      <BaseFindings />
      <section aria-labelledby="how-it-works" className="mx-auto max-w-6xl px-5 pb-16 sm:px-8">
        <h2 id="how-it-works" className="text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-3">
          {steps.map(({ title, description }) => (
            <li key={title}>
              <Card className="h-full">
                <CardHeader><CardTitle><h3>{title}</h3></CardTitle></CardHeader>
                <CardContent className="leading-relaxed text-muted-foreground">{description}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
        <Link href="/hooks" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          View hooks and probe results <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
