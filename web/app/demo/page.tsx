import { Suspense } from "react";
import Link from "next/link";
import { testnetLabel, VerdictReceipt, VerdictStatus, verdictSentence } from "@/components/demo-verdict";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { numberFormat } from "@/lib/format";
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
      <ol className="stagger flex flex-col">
        {result.pools.map(({ pool, verdict }, index) => (
          <li key={pool.id} style={{ "--i": index * 3 } as React.CSSProperties}
            className="grid gap-6 border-t py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-12 lg:py-10">
            <div className="flex flex-col items-start gap-4">
              <h2 className="text-2xl sm:text-3xl">{pool.name}</h2>
              <p className="text-muted-foreground">Built to behave like this: {pool.behaviour.charAt(0).toLowerCase() + pool.behaviour.slice(1)}</p>
              {verdict ? (
                <>
                  <p className="text-lg text-pretty text-ink-soft">What the probe found: {verdictSentence(verdict).replace(/^This hook /, "it ")}</p>
                  <VerdictStatus verdict={verdict} />
                </>
              ) : <p className="text-ink-soft">No verdict recorded yet.</p>}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-1">
                <Button asChild><Link href={`/swap?pool=${pool.id}`}>Swap with a limit</Link></Button>
                <Link href={`/hook/${pool.key.hooks}`} className="link text-sm">Verdict page</Link>
                <a href={`${testnet.explorer}/address/${pool.key.hooks}`} className="link text-sm">Hook on BaseScan</a>
              </div>
            </div>
            {verdict && <VerdictReceipt verdict={verdict} tokens={result.tokens} animate />}
          </li>
        ))}
      </ol>
      <section aria-labelledby="contracts" className="flex flex-col gap-3 border-t pt-8">
        <h2 id="contracts" className="text-xl">Contracts on {testnet.name}</h2>
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
          {contracts.map(([name, address, role]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}, {role}</dt>
              <dd><a href={`${testnet.explorer}/address/${address}`} className="link measured text-sm wrap-anywhere">{address}</a></dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">
          Read live at {testnet.name} block <span className="measured">{numberFormat.format(result.blockNumber)}</span>.
        </p>
      </section>
    </>
  );
}

export default function DemoPage() {
  return (
    <div className="page flex flex-col gap-8 py-10 sm:py-14">
      <header className="flex flex-col items-start gap-4">
        <Badge variant="outline">{testnetLabel}</Badge>
        <h1 className="text-4xl sm:text-5xl">Four hooks, four verdicts</h1>
        <p className="max-w-2xl text-lg text-pretty text-ink-soft">
          We deployed four hooks with known behaviour and probed each one. Every figure below is read from the chain as this page loads.
        </p>
      </header>
      <Suspense fallback={<Skeleton className="h-96 w-full" role="status" aria-label="Reading verdicts from Base Sepolia" />}>
        <Verdicts />
      </Suspense>
    </div>
  );
}
