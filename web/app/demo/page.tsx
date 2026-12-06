import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { testnetLabel, VerdictChip, VerdictReceipt, VerdictStatus } from "@/components/demo-verdict";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tile } from "@/components/visuals";
import { agentName, shortAgentName } from "@/lib/agents";
import { numberFormat, shortAddress } from "@/lib/format";
import { readDemoVerdicts, testnet } from "@/lib/testnet";

export const metadata = { title: "Testnet demo" };
export const dynamic = "force-dynamic";

const contracts = [
  ["ProbeVerifier", testnet.probeVerifier, "records each verdict"],
  ["HookBond", testnet.hookBond, "holds and slashes hook bonds"],
  ["CheckedSwap", testnet.checkedSwap, "swaps with a hook cost limit"],
] as const;

async function Verdicts() {
  const result = await readDemoVerdicts().catch(() => null);
  if (!result) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Couldn’t read {testnet.name}</AlertTitle>
        <AlertDescription>The verdicts live on-chain and the public RPC did not answer. Reload in a moment.</AlertDescription>
      </Alert>
    );
  }

  return (
    <>
      <ol className="grid gap-4 lg:grid-cols-2">
        {result.pools.map(({ pool, verdict }, index) => (
          <li key={pool.id} className="contents">
            <Tile glow index={index} className="flex flex-col">
              <header className="flex flex-col items-start justify-between gap-x-4 gap-y-3 border-b p-4 sm:flex-row sm:p-5">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{pool.name}</h2>
                  <p className="text-sm text-muted-foreground">{pool.behaviour}</p>
                  {verdict && (
                    <p className="text-xs text-muted-foreground">
                      probed by <Link className="link measured" href={`/agents/${verdict.prober.toLowerCase()}`} title={agentName(verdict.prober)}>{shortAgentName(verdict.prober)}</Link>
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-row flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                  {verdict ? <VerdictChip verdict={verdict} /> : <Badge variant="secondary" size="lg">No verdict yet</Badge>}
                  {verdict && <VerdictStatus verdict={verdict} />}
                </div>
              </header>
              {verdict && <VerdictReceipt verdict={verdict} tokens={result.tokens} animate />}
              <footer className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-3 border-t p-4 sm:px-5">
                <Button asChild><Link href={`/swap?pool=${pool.id}`}>Swap with a limit <ArrowRight data-icon="inline-end" aria-hidden="true" /></Link></Button>
                <Link href={`/hook/${pool.key.hooks}`} className="link text-sm">Verdict page</Link>
                <a href={`${testnet.explorer}/address/${pool.key.hooks}`} className="link text-sm">BaseScan</a>
              </footer>
            </Tile>
          </li>
        ))}
      </ol>
      <section aria-labelledby="contracts" data-reveal="" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 id="contracts" className="text-xl font-semibold">Contracts on {testnet.name}</h2>
          <p className="text-xs text-muted-foreground">
            Read live at block <span className="measured">{numberFormat.format(result.blockNumber)}</span>
          </p>
        </div>
        <dl className="grid gap-3 md:grid-cols-3">
          {contracts.map(([name, address, role]) => (
            <div key={name} className="flex flex-col gap-1 rounded-xl border bg-sunken p-4">
              <dt className="font-medium">{name}</dt>
              <dd className="text-sm text-muted-foreground">{role}</dd>
              <dd><a href={`${testnet.explorer}/address/${address}`} className="link measured text-xs wrap-anywhere" title={address}>{shortAddress(address)}</a></dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

export default function DemoPage() {
  return (
    <div className="page flex flex-col gap-10 py-10 sm:py-16">
      <header data-reveal="" className="flex flex-col items-start gap-4">
        <Badge variant="outline" size="lg">{testnetLabel}</Badge>
        <h1 className="display text-5xl sm:text-7xl">Four hooks,<br />four verdicts</h1>
        <p className="text-lg text-ink-soft">Read from the chain as this page loads.</p>
      </header>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" role="status" aria-label="Reading verdicts from Base Sepolia" />}>
        <Verdicts />
      </Suspense>
    </div>
  );
}
