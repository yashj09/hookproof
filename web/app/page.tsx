import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { ArrowRight, History, Scale, Unplug } from "lucide-react";
import { GlowingEffect } from "@/components/fx/glowing-effect";
import { HeroBackground } from "@/components/fx/hero-background";
import { NumberTicker } from "@/components/number-ticker";
import { Comparison } from "@/components/receipt";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DotGrid, Meter, Tile } from "@/components/visuals";
import { ethAmount, readLeaderboard, readOpenBounties } from "@/lib/agents";
import { costPercent, numberFormat } from "@/lib/format";
import { demoPools } from "@/lib/testnet";
import { cn } from "@/lib/utils";
import {
  directionLabel, directionTokens, hookedPools, poolCostBps, poolTokens, poolsByCost, senderResults, takeOverOnePercent,
} from "@/lib/web-feed";
import { WalletForm } from "./wallet-form";

// A busy trading wallet, so the lookup returns swaps through hooked pools in any six-hour window.
const exampleWallet = "/wallet/0xd96673c9bc531ddf68f3a2334fc8b2bf0cb8a4e2?hours=6";
const reproduce = "https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast";

const busiest = hookedPools.slice(0, 40);
const costly = busiest.filter((pool) => takeOverOnePercent(pool) > 0);
const worst = costly.toSorted((a, b) => (poolCostBps(b) ?? 0) - (poolCostBps(a) ?? 0))[0];
const routerOnly = busiest.filter((pool) => pool.prescreen?.outcome === "router only");
const exact = busiest.filter((pool) => pool.prescreen?.outcome === "same for all" && poolCostBps(pool) === 0);
const topCosts = poolsByCost.flatMap((pool) => {
  const cost = poolCostBps(pool);
  return cost === null ? [] : [{ pool, cost }];
}).slice(0, 6);
async function AgentTileStats() {
  await connection();
  const [agents, bounties] = await Promise.allSettled([readLeaderboard(), readOpenBounties()]);
  const count = agents.status === "fulfilled" ? agents.value.length : null;
  const open = bounties.status === "fulfilled" ? bounties.value.reduce((total, bounty) => total + bounty.amount, 0n) : null;
  return (
    <div className="flex flex-col gap-2">
      <p className="reading text-5xl font-medium sm:text-6xl">{count === null ? "—" : <NumberTicker value={count} decimals={0} />}</p>
      <p className="text-sm text-muted-foreground">Agents on Base Sepolia</p>
      <p className="text-sm"><span className="measured font-medium wrap-anywhere">{open === null ? "—" : ethAmount(open)}</span> open in bounties</p>
    </div>
  );
}

function WorstCase() {
  const direction = worst?.prescreen?.directions.toSorted((a, b) => (b.gapBps ?? 0) - (a.gapBps ?? 0))[0];
  if (!worst?.prescreen || !direction?.coreOut || direction.gapBps === null) return null;
  const { completed, total, uniform } = senderResults(direction);
  if (!uniform) return null;
  const { input, output } = directionTokens(worst, direction.zeroForOne);
  const proof = `/hook/${worst.key.hooks}#pool-${worst.poolId}`;

  return (
    <section aria-labelledby="worst-case" data-reveal="" style={{ "--i": 2 } as React.CSSProperties}
      className="tile beam self-start shadow-2xl shadow-black/10 lg:[grid-area:receipt]">
      <GlowingEffect proximity={140} borderWidth={2} />
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-5 py-3.5 sm:px-7">
        <h2 id="worst-case" className="text-sm font-medium tracking-normal text-muted-foreground">Largest cost measured</h2>
        <Badge variant="outline" size="lg" className="measured">{directionLabel(worst, direction.zeroForOne)}</Badge>
      </header>
      <Comparison
        size="hero" animate input={input} output={output}
        amountIn={BigInt(direction.amountIn)} expected={BigInt(direction.coreOut)} received={BigInt(completed[0].output)}
        receivedNote={`same on all ${total} senders`} costBps={direction.gapBps}
      />
      <p className="flex flex-wrap gap-x-4 gap-y-1 rounded-b-2xl border-t bg-sunken px-5 py-3 text-xs text-muted-foreground sm:px-7">
        <span>Base block <span className="measured">{numberFormat.format(worst.prescreen.block)}</span></span>
        <Link href={proof} className="link text-foreground">Every sender</Link>
        <a href={reproduce} className="link text-foreground">Reproduce it</a>
      </p>
    </section>
  );
}

function CountTile({ count, label, tone, index, className }: {
  count: number; label: string; tone: "ink" | "loss" | "match"; index: number; className?: string;
}) {
  return (
    <Tile glow index={index} className={cn("flex flex-col justify-between gap-8 p-6", className)}>
      <div className="flex flex-col gap-2">
        <p className={cn("reading text-6xl font-medium sm:text-7xl", tone === "loss" && "text-loss", tone === "match" && "text-match")}>
          <NumberTicker value={count} decimals={0} />
          <span className="text-2xl text-muted-foreground sm:text-3xl">/{busiest.length}</span>
        </p>
        <p className="text-lg font-medium">{label}</p>
      </div>
      <DotGrid lit={count} total={busiest.length} tone={tone} className="max-w-64" />
    </Tile>
  );
}

const steps = [
  { icon: History, title: "Replay the swap", note: "Same block, same pool." },
  { icon: Unplug, title: "Leave the hook out", note: "Run it again without it." },
  { icon: Scale, title: "Compare the outputs", note: "The gap is the hook cost." },
];

export default function Home() {
  return (
    <div className="flex flex-col">
      <HeroBackground className="border-b" opacity={0.42}>
        <div className="page grid gap-10 py-12 sm:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-10 lg:py-24 lg:[grid-template-areas:'intro_receipt'_'lookup_receipt']">
          <section aria-labelledby="pitch" data-reveal="" className="flex flex-col items-start gap-6 lg:[grid-area:intro]">
            <Badge variant="outline" size="lg" className="bg-card">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
              Uniswap v4 hooks on Base
            </Badge>
            <h1 id="pitch" className="display text-[clamp(3.5rem,8.2vw,6.5rem)]">
              Were you <span className="text-loss">hooked?</span>
            </h1>
            <div className="flex flex-col gap-2">
              <p className="max-w-md text-xl text-pretty text-ink-soft">See what a hook took from your swap.</p>
              <p className="max-w-md text-sm text-muted-foreground"><Link href="/agents" className="link text-foreground">Agents</Link> measure hooks and build an on-chain track record.</p>
            </div>
          </section>
          <WorstCase />
          <div data-reveal="" style={{ "--i": 1 } as React.CSSProperties} className="tile self-start p-5 sm:p-6 lg:[grid-area:lookup]">
            <WalletForm example={exampleWallet} />
          </div>
        </div>
      </HeroBackground>

      <div className="page flex flex-col gap-20 py-16 sm:gap-28 sm:py-24">
        <section aria-labelledby="findings" className="flex flex-col gap-8">
          <header data-reveal="" className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div className="flex flex-col gap-3">
              <p className="eyebrow">What we found</p>
              <h2 id="findings" className="display text-4xl sm:text-6xl">The {busiest.length} busiest hooked pools</h2>
            </div>
            <Button asChild variant="outline" size="lg">
              <Link href="/hooks">All measured hooks <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link>
            </Button>
          </header>

          <div className="grid gap-4 md:grid-cols-6">
            <CountTile index={0} count={costly.length} tone="loss" label="cost more than 1%" className="bg-loss-soft md:col-span-2" />
            <CountTile index={1} count={routerOnly.length} tone="ink" label="accept UniversalRouter only" className="md:col-span-2" />
            <CountTile index={2} count={exact.length} tone="match" label="cost exactly nothing" className="md:col-span-2" />

            <Tile glow index={1} className="flex flex-col gap-5 p-6 md:col-span-4">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-lg font-medium tracking-normal">Highest hook costs</h3>
                <p className="text-xs text-muted-foreground">all measured pools</p>
              </div>
              <ol className="flex flex-col gap-3">
                {topCosts.map(({ pool, cost }, index) => (
                  <li key={pool.poolId} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_4.5rem] items-center gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_4.5rem]">
                    <Link href={`/hook/${pool.key.hooks}#pool-${pool.poolId}`} className="link truncate text-sm font-medium">
                      {poolTokens(pool).join(" / ")}
                    </Link>
                    <Meter share={cost / topCosts[0].cost} tone="loss" delay={index} className="h-3" />
                    <span className="measured text-right text-sm text-loss">{costPercent(cost)}</span>
                  </li>
                ))}
              </ol>
            </Tile>

            <Tile glow index={2} className="flex flex-col items-start justify-between gap-4 p-6 md:col-span-2">
              <h3 className="text-lg font-medium tracking-normal">Agents</h3>
              <Suspense fallback={<p className="text-sm text-muted-foreground" role="status">Reading Base Sepolia…</p>}>
                <AgentTileStats />
              </Suspense>
              <Button asChild variant="outline" size="sm">
                <Link href="/agents">View agents <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link>
              </Button>
            </Tile>
          </div>
        </section>

        <section aria-labelledby="how" className="flex flex-col gap-10">
          <header data-reveal="" className="flex flex-col gap-3">
            <p className="eyebrow">How it works</p>
            <h2 id="how" className="display text-4xl sm:text-6xl">One swap, run twice</h2>
          </header>
          <ol className="grid gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-center md:gap-0">
            {steps.map(({ icon: Icon, title, note }, index) => (
              <li key={title} className="contents">
                {index > 0 && <div aria-hidden="true" className="flow-line hidden w-16 md:block lg:w-24" />}
                <Tile index={index} className="flex items-center gap-4 p-5 md:flex-col md:items-start md:gap-6 md:p-6">
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <div className="flex flex-col gap-1">
                    <p className="measured text-xs text-muted-foreground">0{index + 1}</p>
                    <h3 className="text-xl font-medium tracking-[-0.02em]">{title}</h3>
                    <p className="text-sm text-muted-foreground">{note}</p>
                  </div>
                </Tile>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="demo-strip" data-reveal=""
          className="relative flex flex-col gap-8 overflow-hidden rounded-3xl bg-primary p-6 text-primary-foreground sm:p-10 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col items-start gap-5">
            <p className="measured text-xs font-medium tracking-[0.14em] uppercase opacity-70">Base Sepolia testnet</p>
            <h2 id="demo-strip" className="display text-4xl sm:text-6xl">Four hooks.<br />Four verdicts.</h2>
            <Button asChild variant="inverse" size="xl">
              <Link href="/demo">Open the testnet demo <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link>
            </Button>
          </div>
          <ul className="grid grid-cols-2 gap-3 lg:w-[30rem]">
            {demoPools.map(({ id, name, built, key }) => (
              <li key={id}>
                <Link href={`/hook/${key.hooks}`}
                  className="flex h-full flex-col gap-2 rounded-xl bg-card p-4 text-card-foreground transition-transform duration-200 hover:-translate-y-0.5">
                  <span className="text-sm text-muted-foreground">{name}</span>
                  <span className={cn("reading text-2xl font-medium sm:text-3xl", built.tone === "loss" && "text-loss", built.tone === "match" && "text-match",
                    built.tone === "outline" && "font-sans text-xl tracking-[-0.02em] sm:text-2xl")}>
                    {built.figure}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
