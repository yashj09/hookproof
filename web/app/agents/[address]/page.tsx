import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tile } from "@/components/visuals";
import { agentName, errorBps, ethAmount, poolName, readAgent, readAgentProbes } from "@/lib/agents";
import { sepoliaReader } from "@/lib/chain";
import { numberFormat, shortAddress } from "@/lib/format";
import { testnet } from "@/lib/testnet";
import { AgentEmpty, AgentReadError, AgentStat } from "../agent-ui";

export const metadata = { title: "Agent record" };
export const dynamic = "force-dynamic";

const ensKeys = [
  "agent-context", "hookproof.probes", "hookproof.slashesWon", "hookproof.bountiesClaimed",
  "hookproof.bountyWei", "hookproof.predictions", "hookproof.meanErrorBps", "hookproof.lastProbeBlock", "url",
];
const universalResolverAddress = "0x24e1d8e068620b647ca097f961a61055f4f42d72";

async function EnsRecords({ name }: { name: string }) {
  const client = sepoliaReader();
  const resolved = await Promise.allSettled(ensKeys.map((key) => client.getEnsText({ name, key, universalResolverAddress })));
  const records = resolved.flatMap((result, index) =>
    result.status === "fulfilled" && result.value ? [{ key: ensKeys[index], value: result.value }] : []);
  if (records.length === 0) return null;
  return (
    <section data-reveal="" aria-labelledby="ens" className="flex flex-col gap-4">
      <h2 id="ens" className="display text-3xl sm:text-4xl">ENS text records</h2>
      <p className="text-sm text-muted-foreground">Resolved on Ethereum Sepolia through the signed CCIP-Read gateway.</p>
      <dl className="divide-y rounded-2xl border bg-card px-4 sm:px-5">
        {records.map(({ key, value }) => (
          <div key={key} className="grid gap-1 py-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <dt className="measured text-sm text-muted-foreground">{key}</dt>
            <dd className="measured min-w-0 text-sm wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

async function StatusCard({ address }: { address: Address }) {
  const agent = await readAgent(address).catch(() => null);
  if (!agent) return <AgentReadError subject="the agent record" />;
  return (
    <Tile glow className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3 sm:px-6">
        <h2 className="text-lg font-medium">On-chain record</h2>
        <p className="text-sm text-muted-foreground">
          {agent.lastProbeBlock === null ? "No probes recorded" : (
            <>Last probe at block <a className="link measured" href={`${testnet.explorer}/block/${agent.lastProbeBlock}`}>{numberFormat.format(agent.lastProbeBlock)}</a></>
          )}
        </p>
      </div>
      <dl className="grid grid-cols-2 max-sm:[&>div:nth-child(-n+2)]:border-b max-sm:[&>div:nth-child(odd)]:border-r sm:grid-cols-4 sm:divide-x">
        <AgentStat label="Probes" value={agent.probes} />
        <AgentStat label="Slashes won" value={agent.slashesWon} />
        <AgentStat label="Bounties claimed" value={agent.bountiesClaimed} note={ethAmount(agent.bountyWei)} />
        <AgentStat label="Predictions scored" value={agent.predictions} note={agent.meanErrorBps === null
          ? "— mean error" : `${errorBps(agent.meanErrorBps)} mean error · ${agent.within5Bps} within 5 bps`} />
      </dl>
    </Tile>
  );
}

async function Probes({ address }: { address: Address }) {
  const probes = await readAgentProbes(address).catch(() => null);

  return (
    <section data-reveal="" aria-labelledby="probes" className="flex flex-col gap-4">
      <h2 id="probes" className="display text-3xl sm:text-4xl">Probes</h2>
      {probes === null ? <AgentReadError subject="probe history" /> : probes.length === 0 ? (
        <AgentEmpty title="No probes recorded yet">This address hasn’t recorded a verdict on Base Sepolia.</AgentEmpty>
      ) : (
        <ol className="divide-y rounded-2xl border bg-card">
          {probes.map(({ args, blockNumber, transactionHash }) => (
            <li key={args.probeId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <div>
                <p className="font-medium">{poolName(args.poolId)}</p>
                <p className="measured text-xs text-muted-foreground">Block {numberFormat.format(blockNumber)}</p>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                <Link className="link" href={`/agents/probe/${args.probeId}?block=${blockNumber}`}>Verdict #{args.probeId}</Link>
                <a className="link" href={`${testnet.explorer}/tx/${transactionHash}`}>BaseScan</a>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default async function AgentPage({ params }: { params: Promise<{ address: string }> }) {
  const { address: input } = await params;
  if (!isAddress(input, { strict: false })) notFound();
  const address = getAddress(input);
  const name = agentName(address);

  return (
    <div className="page flex flex-col gap-8 py-10 sm:gap-10 sm:py-16">
      <header data-reveal="" className="flex min-w-0 flex-col items-start gap-4">
        <Button asChild variant="ghost" size="sm">
          <Link href="/agents"><ArrowLeft data-icon="inline-start" aria-hidden="true" />Agents</Link>
        </Button>
        <Badge variant="outline">{testnet.name}</Badge>
        <h1 className="display text-4xl sm:text-6xl">Agent record</h1>
        <p className="measured text-xs wrap-anywhere sm:text-lg">{address.toLowerCase()}<wbr />.prober.hookproof.eth</p>
        <a className="link measured text-sm text-muted-foreground" href={`${testnet.explorer}/address/${address}`}>{shortAddress(address)} on BaseScan</a>
      </header>
      <Suspense fallback={<Skeleton className="h-32 w-full" role="status" aria-label="Reading the agent record" />}>
        <StatusCard address={address} />
      </Suspense>
      <Suspense fallback={null}><Probes address={address} /></Suspense>
      <Suspense fallback={null}><EnsRecords name={name} /></Suspense>
    </div>
  );
}
