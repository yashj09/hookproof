import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { testnetLabel, VerdictReceipt, VerdictStatus, verdictSentence } from "@/components/demo-verdict";
import { matches } from "@/components/receipt";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { costPercent, numberFormat } from "@/lib/format";
import { demoPoolForHook, readDemoVerdicts, testnet, type DemoPool } from "@/lib/testnet";
import { poolCostBps, poolsForHook, type FeedPool } from "@/lib/web-feed";
import { EnsRecords } from "./ens-records";
import { MainnetPools } from "./mainnet-pools";

export const metadata = { title: "Hook" };
export const dynamic = "force-dynamic";

const reproduce = "https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast";

function mainnetVerdict(pools: FeedPool[]) {
  const measured = pools.filter((pool) => pool.prescreen);
  if (measured.length === 0) return { sentence: "We have not measured this hook yet.", cost: null };
  const worst = measured.toSorted((a, b) => (poolCostBps(b) ?? -1) - (poolCostBps(a) ?? -1))[0];
  const cost = poolCostBps(worst);
  if (cost === null) return { sentence: "Nobody we tried could swap through this hook.", cost };
  const who = worst.prescreen?.outcome === "router only"
    ? "through UniversalRouter, the only sender it accepts"
    : worst.prescreen?.outcome === "same for all" ? "for every sender" : "in the worst case";
  return matches(cost)
    ? { sentence: `This hook returned the same as the swap without it, ${who}.`, cost }
    : { sentence: `This hook returned ${costPercent(cost)} less than the same swap without it, ${who}.`, cost };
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
      <h1 className="max-w-4xl text-3xl text-pretty sm:text-5xl">
        {verdict ? verdictSentence(verdict) : "This demo hook has no verdict yet."}
      </h1>
      <p className="max-w-2xl text-muted-foreground">{pool.name}. {pool.behaviour}</p>
      {verdict && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-12">
          <div className="flex flex-col items-start gap-5">
            <VerdictStatus verdict={verdict} />
            <Button asChild><Link href={`/swap?pool=${pool.id}`}>Swap with a limit</Link></Button>
          </div>
          <VerdictReceipt verdict={verdict} tokens={result.tokens} animate />
        </div>
      )}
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
    <div className="page flex flex-col gap-8 py-10 sm:py-14">
      <header className="flex flex-col items-start gap-4">
        <Link href={demo ? "/demo" : "/hooks"} className="link text-sm text-muted-foreground">{demo ? "Testnet demo" : "All hooks"}</Link>
        {demo && <Badge variant="outline">{testnetLabel}</Badge>}
        {demo ? (
          <Suspense fallback={<Skeleton className="h-40 w-full" role="status" aria-label="Reading the verdict from Base Sepolia" />}>
            <DemoHook pool={demo} />
          </Suspense>
        ) : (
          <h1 className="max-w-4xl text-3xl text-pretty sm:text-5xl">{verdict.sentence}</h1>
        )}
        <p className="max-w-3xl text-sm text-muted-foreground">
          Hook <a href={`${explorer}/address/${hook}`} className="link measured text-foreground wrap-anywhere">{hook}</a>
          {!demo && block !== undefined && (
            <>. Measured on {pools.length === 1 ? "one pool" : `${pools.length} pools`} at Base block{" "}
              <span className="measured">{numberFormat.format(block)}</span>, read-only.{" "}
              <a href={reproduce} className="link text-foreground">Reproduce the measurement</a></>
          )}.
        </p>
      </header>

      {demo ? (
        <Suspense fallback={null}><EnsRecords hook={hook} /></Suspense>
      ) : <MainnetPools pools={pools} />}
    </div>
  );
}
