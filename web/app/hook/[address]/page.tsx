import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { formatUnits, getAddress, isAddress, zeroAddress, type Address } from "viem";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { numberFormat, shortAddress } from "@/lib/format";
import { poolsForHook } from "@/lib/hooked-pools";
import { readVerdicts, type Probe } from "@/lib/verdicts";
import { EnsRecords } from "./ens-records";

export const metadata = { title: "Hook details" };
export const dynamic = "force-dynamic";

function ProbeCard({ probe }: { probe: Probe }) {
  const { pathFailures, deliveredOut, flags, takeBps } = probe;
  const measurements = [
    { label: "Swap input", value: probe.amountIn },
    { label: "CoreSim hookless output", value: probe.coreOut },
    { label: "V4Quoter output", value: probe.quoterOut, failure: 1 },
    { label: "UniversalRouter-path output", value: probe.routerOut, failure: 2 },
    { label: "Fresh-path output", value: probe.freshOut, failure: 4 },
    { label: "Actual swap output", value: probe.actualOut },
    { label: "Output delivered to recipient", value: deliveredOut },
    { label: "Take versus CoreSim", value: probe.takeVsCore },
  ];
  const flagLabels = [
    [1, pathFailures !== null && (pathFailures & 6)
      ? "One sender path failed while the other returned output"
      : "UniversalRouter and fresh path behaved differently"],
    [2, "V4Quoter and actual output differed"],
    [4, `Output ${formatUnits(BigInt(takeBps), 2)}% below an exact hookless re-run`],
    [8, "Measured take exceeded the bonded declaration"],
  ] as const;

  return (
    <Card>
      <CardHeader>
        <CardTitle><h3>Probe {numberFormat.format(probe.probeId)}</h3></CardTitle>
        <CardDescription className="flex flex-wrap gap-x-4 gap-y-1">
          <a className="text-primary hover:underline" href={`https://basescan.org/block/${probe.blockNumber}`}>Base block {numberFormat.format(probe.blockNumber)}</a>
          {probe.transactionHash && (
            <a className="text-primary hover:underline" href={`https://basescan.org/tx/${probe.transactionHash}`}>Probe transaction</a>
          )}
          <span title={probe.poolId}>Pool <span className="font-mono text-xs">{shortAddress(probe.poolId)}</span></span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{numberFormat.format(takeBps)} bps take</Badge>
          {flags === 0 && <Badge variant="secondary">No flags recorded</Badge>}
          {flagLabels.map(([flag, label]) => (flags & flag) !== 0 && (
            <Badge key={flag} variant="secondary" className="h-auto max-w-full whitespace-normal">{label}</Badge>
          ))}
        </div>
        <dl className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {measurements.map(({ label, value, failure }) => value !== null && (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-mono tabular-nums">
                {failure && pathFailures !== null && (pathFailures & failure) ? "Path failed" : numberFormat.format(value)}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

const emptyMessages = {
  unconfigured: "The Base ProbeVerifier address has not been configured.",
  invalid: "The configured Base ProbeVerifier address is invalid.",
  unavailable: "Couldn’t read probe verdicts from Base. Try again in a moment.",
  noProbes: "No probe yet for this hook.",
};

async function Verdicts({ hook }: { hook: Address }) {
  const result = await readVerdicts(hook);
  const empty = result.status !== "ready" ? result.status : result.probes.length === 0 ? "noProbes" : null;
  return (
    <section aria-labelledby="base-verdicts" className="space-y-4">
      <div>
        <h2 id="base-verdicts" className="text-xl font-semibold">Base probe verdicts</h2>
        {result.status === "ready" && (
          <p className="mt-1 text-sm text-muted-foreground">
            From <a href={`https://basescan.org/address/${result.registry}`} className="text-primary hover:underline">ProbeVerifier</a>.
            {result.probes.length > 0 && " Swap amounts are in raw input or output token units."}
          </p>
        )}
      </div>
      {empty ? (
        <Card>
          <Empty><EmptyHeader><EmptyTitle>{emptyMessages[empty]}</EmptyTitle></EmptyHeader></Empty>
        </Card>
      ) : result.status === "ready" && result.probes.map((probe) => <ProbeCard key={probe.probeId} probe={probe} />)}
    </section>
  );
}

export default async function HookPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address) || address === zeroAddress) notFound();
  const hook = getAddress(address);
  const pools = poolsForHook(hook);

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/hooks" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Hook leaderboard
      </Link>
      <h1 className="text-4xl font-semibold tracking-tight">Hook details</h1>
      <a href={`https://basescan.org/address/${hook}`} className="mt-3 inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline sm:text-sm" title={hook}>
        <span className="sm:hidden">{shortAddress(hook)}</span>
        <span className="hidden sm:inline">{hook}</span>
        <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </a>
      <div className="mt-8 space-y-8">
        <Suspense fallback={<Skeleton className="h-36" role="status" aria-label="Loading Base probe verdicts" />}>
          <Verdicts hook={hook} />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-36" role="status" aria-label="Resolving Sepolia ENS records" />}>
          <EnsRecords hook={hook} />
        </Suspense>
      </div>
      <Card className="mt-8">
        <CardHeader><CardTitle><h2>Pools</h2></CardTitle></CardHeader>
        <CardContent>
          {pools.length === 0 ? (
            <p className="text-sm text-muted-foreground">No scan records for this hook yet.</p>
          ) : (
            <ul className="divide-y">
              {pools.map(({ poolId, key }) => (
                <li key={poolId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 space-y-1">
                    <div className="font-mono text-xs break-all">{poolId}</div>
                    <div className="text-sm text-muted-foreground">
                      <span title={key.currency0}>{key.currency0 === zeroAddress ? "ETH" : shortAddress(key.currency0)}</span>
                      {" / "}
                      <span title={key.currency1}>{key.currency1 === zeroAddress ? "ETH" : shortAddress(key.currency1)}</span>
                    </div>
                  </div>
                  <Link href={{ pathname: "/swap", query: key }} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    Swap with a take limit
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
