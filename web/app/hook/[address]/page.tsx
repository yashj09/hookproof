import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { testnetLabel, VerdictChip, VerdictReceipt, VerdictStatus } from "@/components/demo-verdict";
import { Cost, matches } from "@/components/receipt";
import { Tile } from "@/components/visuals";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { costPercent, numberFormat } from "@/lib/format";
import { demoPoolForHook, readDemoVerdicts, testnet, type DemoPool } from "@/lib/testnet";
import { outcomeLabels, poolCostBps, poolsForHook, type FeedPool } from "@/lib/web-feed";
import { EnsRecords } from "./ens-records";
import { MainnetPools } from "./mainnet-pools";

export const metadata = { title: "Hook" };
export const dynamic = "force-dynamic";

const reproduce = "https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast";

function mainnetVerdict(pools: FeedPool[]) {
  const measured = pools.filter((pool) => pool.prescreen);
  if (measured.length === 0) return { sentence: "We have not measured this hook yet.", cost: null, outcome: null };
  const worst = measured.toSorted((a, b) => (poolCostBps(b) ?? -1) - (poolCostBps(a) ?? -1))[0];
  const cost = poolCostBps(worst);
  const outcome = worst.prescreen ? outcomeLabels[worst.prescreen.outcome] : null;
  if (cost === null) return { sentence: "Nobody we tried could swap through this hook.", cost, outcome };
  const who = worst.prescreen?.outcome === "router only"
    ? "through UniversalRouter, the only sender it accepts"
    : worst.prescreen?.outcome === "same for all" ? "for every sender" : "in the worst case";
  return matches(cost)
    ? { sentence: `This hook returned the same as the swap without it, ${who}.`, cost, outcome }
    : { sentence: `This hook returned ${costPercent(cost)} less than the same swap without it, ${who}.`, cost, outcome };
}

async function DemoHook({ pool }: { pool: DemoPool }) {
  const result = await readDemoVerdicts().catch(() => null);
  const verdict = result?.pools.find((entry) => entry.pool.id === pool.id)?.verdict;
  if (!result) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Couldn’t read {testnet.name}</AlertTitle>
        <AlertDescription>The verdict lives on-chain and the public RPC did not answer. Reload in a moment.</AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      <div className="flex flex-col items-start gap-4">
        <h1 className="display text-5xl sm:text-7xl">{pool.name}</h1>
        <p className="text-lg text-ink-soft">{pool.behaviour}</p>
      </div>
      {verdict ? (
        <Tile glow className="flex w-full max-w-3xl flex-col">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5">
            <VerdictChip verdict={verdict} />
            <VerdictStatus verdict={verdict} />
          </header>
          <VerdictReceipt verdict={verdict} tokens={result.tokens} animate />
          <footer className="flex border-t p-4 sm:px-5">
            <Button asChild size="lg"><Link href={`/swap?pool=${pool.id}`}>Swap with a limit <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link></Button>
          </footer>
        </Tile>
      ) : <p className="text-ink-soft">This demo hook has no verdict yet.</p>}
    </>
  );
}

export default async function HookPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address) || address === zeroAddress) notFound();
  const hook: Address = getAddress(address);
  const demo = demoPoolForHook(hook);
  const pools = demo ? [] : poolsForHook(hook);
  const verdict = mainnetVerdict(pools);
  const block = pools.find((pool) => pool.prescreen)?.prescreen?.block;
  const explorer = demo ? testnet.explorer : "https://basescan.org";

  return (
    <div className="page flex flex-col gap-10 py-10 sm:py-16">
      <header className="flex flex-col items-start gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="ghost" size="sm">
            <Link href={demo ? "/demo" : "/hooks"}><ArrowLeft data-icon="inline-start" aria-hidden="true" />{demo ? "Testnet demo" : "All hooks"}</Link>
          </Button>
          {demo && <Badge variant="outline">{testnetLabel}</Badge>}
        </div>
        {demo ? (
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" role="status" aria-label="Reading the verdict from Base Sepolia" />}>
            <DemoHook pool={demo} />
          </Suspense>
        ) : (
          <div data-reveal="" className="flex flex-col items-start gap-4">
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              {verdict.cost === null
                ? <p className="display text-6xl text-muted-foreground sm:text-8xl">n/a</p>
                : <Cost bps={verdict.cost} animate className="reading text-7xl font-medium sm:text-[7.5rem]" />}
              <div className="flex flex-col items-start gap-2 pb-2 sm:pb-4">
                <p className="eyebrow">Hook cost</p>
                {verdict.outcome && <Badge variant="outline" size="lg">{verdict.outcome === "Anyone" ? "Open to any sender" : verdict.outcome}</Badge>}
              </div>
            </div>
            <h1 className="max-w-2xl text-xl font-normal tracking-normal text-pretty text-ink-soft sm:text-2xl sm:leading-snug">{verdict.sentence}</h1>
          </div>
        )}
        <p className="flex max-w-full flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Hook <a href={`${explorer}/address/${hook}`} className="link measured text-foreground wrap-anywhere">{hook}</a></span>
          {!demo && block !== undefined && (
            <>
              <span>{pools.length === 1 ? "One pool" : `${pools.length} pools`}, Base block <span className="measured">{numberFormat.format(block)}</span>, read-only</span>
              <a href={reproduce} className="link text-foreground">Reproduce the measurement</a>
            </>
          )}
        </p>
      </header>

      {demo ? (
        <Suspense fallback={null}><EnsRecords hook={hook} /></Suspense>
      ) : <MainnetPools pools={pools} />}
    </div>
  );
}
