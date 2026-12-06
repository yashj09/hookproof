import Link from "next/link";
import { Comparison } from "@/components/receipt";
import { Button } from "@/components/ui/button";
import { costPercent, numberFormat } from "@/lib/format";
import {
  directionLabel, directionTokens, hookedPools, poolCostBps, poolTokens, senderResults, takeOverOnePercent, webFeed,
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

function WorstCase() {
  const direction = worst?.prescreen?.directions.toSorted((a, b) => (b.gapBps ?? 0) - (a.gapBps ?? 0))[0];
  if (!worst?.prescreen || !direction?.coreOut || direction.gapBps === null) return null;
  const { completed, total, uniform } = senderResults(direction);
  if (!uniform) return null;
  const { input, output } = directionTokens(worst, direction.zeroForOne);
  const proof = `/hook/${worst.key.hooks}#pool-${worst.poolId}`;

  return (
    <section aria-labelledby="worst-case" className="panel beam overflow-hidden lg:[grid-area:receipt]">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3 sm:px-5">
        <h2 id="worst-case" className="text-base tracking-normal">The largest hook cost we measured</h2>
        <p className="text-sm text-muted-foreground">{directionLabel(worst, direction.zeroForOne)}, Base mainnet</p>
      </header>
      <Comparison
        size="hero" animate input={input} output={output}
        amountIn={BigInt(direction.amountIn)} expected={BigInt(direction.coreOut)} received={BigInt(completed[0].output)}
        receivedNote={`the same through all ${total} senders we tried`} costBps={direction.gapBps}
      />
      <p className="border-t bg-sunken px-4 py-3 text-sm text-muted-foreground sm:px-5">
        Measured at Base block <span className="measured">{numberFormat.format(worst.prescreen.block)}</span>.{" "}
        <Link href={proof} className="link text-foreground">See every sender</Link> or{" "}
        <a href={reproduce} className="link text-foreground">reproduce it yourself</a>.
      </p>
    </section>
  );
}

function Finding({ count, children }: { count: number; children: React.ReactNode }) {
  return (
    <li className="grid gap-x-8 gap-y-1 py-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-baseline">
      <p className="reading text-3xl">{count} of {busiest.length}</p>
      <p className="max-w-2xl text-pretty text-ink-soft">{children}</p>
    </li>
  );
}

export default function Home() {
  return (
    <div className="page flex flex-col gap-14 py-10 sm:gap-20 sm:py-16">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:[grid-template-areas:'intro_receipt'_'lookup_receipt']">
        <section aria-labelledby="pitch" className="flex flex-col gap-4 lg:pt-6 lg:[grid-area:intro]">
          <h1 id="pitch" className="text-5xl sm:text-6xl lg:text-7xl">Were you hooked?</h1>
          <p className="max-w-md text-pretty text-lg text-ink-soft">
            Hookproof measures what a Uniswap v4 hook took from a swap, against a re-run without the hook.
          </p>
        </section>
        <WorstCase />
        <div className="lg:[grid-area:lookup]"><WalletForm example={exampleWallet} /></div>
      </div>

      <section aria-labelledby="findings" className="flex flex-col gap-2">
        <h2 id="findings" className="text-2xl sm:text-3xl">The 40 busiest hooked pools on Base</h2>
        <ol className="stagger divide-y border-y">
          <Finding count={routerOnly.length}>
            accept swaps only through Uniswap’s UniversalRouter. Every other sender we tried was refused.
          </Finding>
          <Finding count={costly.length}>
            returned over 1% less than the re-run without the hook.
            {worst && <> The largest is {costPercent(poolCostBps(worst) ?? 0)}, on {poolTokens(worst).join(" / ")}.</>}
          </Finding>
          <Finding count={exact.length}>
            returned exactly what the re-run without the hook returns, to every sender.
          </Finding>
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 pt-3">
          <p className="max-w-2xl text-sm text-muted-foreground">
            How it works: we replay each swap at the same block, on the same pool, with the hook left out, and compare what comes back.
            Busiest means most swaps from UniversalRouter and 0x Settler in the {webFeed.window.days} days scanned.
          </p>
          <Button asChild variant="outline"><Link href="/hooks">See all measured hooks</Link></Button>
        </div>
      </section>

      <section aria-labelledby="demo-strip" className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 rounded-xl border bg-sunken px-4 py-5 sm:px-6">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="demo-strip" className="text-xl">Try it on a testnet</h2>
          <p className="text-pretty text-muted-foreground">
            Four demo hooks of our own on Base Sepolia, each with a verdict recorded on-chain, and a swap that reverts if the hook costs more than your limit.
          </p>
        </div>
        <Button asChild><Link href="/demo">Open the testnet demo</Link></Button>
      </section>
    </div>
  );
}
