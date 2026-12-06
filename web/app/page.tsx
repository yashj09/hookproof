import Link from "next/link";
import { ArrowRight, Layers3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { numberFormat } from "@/lib/format";
import { hookedPools, poolTokens, routerMatchesHookless, takeOverOnePercent, webFeed } from "@/lib/web-feed";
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
    <section aria-labelledby="base-findings" className="mx-auto flex max-w-6xl flex-col gap-4 px-5 pb-10 sm:gap-5 sm:px-8 sm:pb-14">
      <h2 id="base-findings" className="text-2xl font-semibold tracking-tight sm:text-3xl">What we found on Base</h2>
      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle><h3>Hooked pools with routed flow</h3></CardTitle>
            <p className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{numberFormat.format(scanSummary.routedPools)}</p>
          </CardHeader>
          <CardContent className="leading-relaxed text-muted-foreground">
            Of {numberFormat.format(scanSummary.hookedPools)} hooked pools with swaps over {scanSummary.windowDays} days, these received swaps sent by UniversalRouter or 0x Settler.
            UniversalRouter sent {percentFormat.format(scanSummary.routerSwaps / hookedSwaps)} of the {numberFormat.format(hookedSwaps)} swaps into hooked pools.
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle><h3>Accepted only UniversalRouter</h3></CardTitle>
            <p className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{routerOnly.length} of {topPools.length}</p>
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
            <p className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{takes.length} of {topPools.length}</p>
          </CardHeader>
          <CardContent className="leading-relaxed text-muted-foreground">
            Among the top pools, compared with an exact hookless re-run.
            {largest && (
              <> The largest gap was {percentFormat.format(largest.take)} in{" "}
                <Link href={`/hook/${largest.pool.key.hooks}#pool-${largest.pool.poolId}`} className="font-medium text-primary underline underline-offset-3">
                  {poolTokens(largest.pool).join(" / ")}
                </Link>.
              </>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {webFeed.prescreenBlock !== null && (
          <p className="text-sm text-muted-foreground">
            Read-only measurements at Base block {numberFormat.format(webFeed.prescreenBlock)}. Reproduce with the{" "}
            <a href="https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast" className="text-primary underline underline-offset-3">cast commands in the repository</a>.
          </p>
        )}
        <Button asChild variant="outline">
          <Link href="/hooks">Hook leaderboard <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link>
        </Button>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="relative isolate">
      <div className="hero-grid pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem]" aria-hidden="true" />
      <section aria-labelledby="pitch" className="mx-auto grid max-w-6xl items-center gap-6 px-5 py-8 sm:px-8 sm:py-14 md:grid-cols-[1.25fr_1fr] md:gap-10 lg:py-17">
        <div className="flex flex-col items-start gap-3 sm:gap-4">
          <Badge variant="secondary">
            <Layers3 data-icon="inline-start" aria-hidden="true" /> Base mainnet
          </Badge>
          <h1 id="pitch" className="text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">Were you hooked?</h1>
          <p className="max-w-lg text-pretty leading-relaxed text-muted-foreground sm:text-lg">
            Uniswap v4 hooks can change what a swap pays. Hookproof compares swap outputs with an exact hookless re-run.
          </p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle><h2>Look up your swaps</h2></CardTitle>
          </CardHeader>
          <CardContent><WalletForm /></CardContent>
        </Card>
      </section>
      <BaseFindings />
      <section aria-labelledby="how-it-works" className="mx-auto flex max-w-6xl flex-col gap-4 px-5 pb-12 sm:gap-5 sm:px-8">
        <h2 id="how-it-works" className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        <ol className="grid gap-3 md:grid-cols-3">
          {steps.map(({ title, description }) => (
            <li key={title}>
              <Card className="h-full">
                <CardHeader><CardTitle><h3>{title}</h3></CardTitle></CardHeader>
                <CardContent className="leading-relaxed text-muted-foreground">{description}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
