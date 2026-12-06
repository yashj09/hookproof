import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tile } from "@/components/visuals";
import { agentName, poolName, readProbe } from "@/lib/agents";
import { costPercent, numberFormat } from "@/lib/format";
import { flag, testnet } from "@/lib/testnet";
import { AgentReadError } from "../../agent-ui";

export const metadata = { title: "Probe verdict" };
export const dynamic = "force-dynamic";

const flags = [
  [flag.senderDependent, "Sender-dependent output"],
  [flag.quoteMismatch, "Quote mismatch"],
  [flag.costOverTolerance, "Take above tolerance"],
  [flag.exceedsDeclared, "Take above declared fee"],
] as const;

export default async function ProbePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ block?: string }>;
}) {
  const [{ id }, { block }] = await Promise.all([params, searchParams]);
  if (!/^\d{1,10}$/.test(id) || Number(id) > 0xffffffff || typeof block !== "string" || !/^\d{1,16}$/.test(block)) notFound();
  const probe = await readProbe(Number(id), BigInt(block)).catch(() => null);
  if (probe === undefined) notFound();

  return (
    <div className="page flex flex-col gap-8 py-10 sm:py-16">
      <header data-reveal="" className="flex flex-col items-start gap-4">
        <Button asChild variant="ghost" size="sm">
          <Link href={probe ? `/agents/${probe.args.prober.toLowerCase()}` : "/agents"}>
            <ArrowLeft data-icon="inline-start" aria-hidden="true" />{probe ? "Agent record" : "Agents"}
          </Link>
        </Button>
        <Badge variant="outline">{testnet.name}</Badge>
        <h1 className="display text-4xl sm:text-6xl">Verdict #{Number(id)}</h1>
      </header>
      {probe === null ? <AgentReadError subject="the probe verdict" /> : (
        <Tile glow className="flex max-w-3xl flex-col gap-4 p-5 sm:p-7">
          <h2 className="text-xl font-medium" title={probe.args.poolId}>{poolName(probe.args.poolId)}</h2>
          <div>
            <p className="reading text-5xl font-medium">{costPercent(probe.args.takeBps)}</p>
            <p className="text-sm text-muted-foreground">Hook cost recorded by ProbeVerifier</p>
          </div>
          {probe.args.flags !== 0 && (
            <ul className="flex flex-wrap gap-2">
              {flags.filter(([mask]) => probe.args.flags & mask).map(([, label]) => (
                <li key={label}><Badge variant="outline">{label}</Badge></li>
              ))}
            </ul>
          )}
          <p className="text-sm text-muted-foreground">
            Probed by <Link className="link measured wrap-anywhere" href={`/agents/${probe.args.prober.toLowerCase()}`}>{agentName(probe.args.prober)}</Link>
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <a className="link" href={`${testnet.explorer}/address/${probe.args.hook}`}>Hook contract</a>
            <a className="link" href={`${testnet.explorer}/block/${probe.blockNumber}`}>Block {numberFormat.format(probe.blockNumber)}</a>
            <a className="link" href={`${testnet.explorer}/tx/${probe.transactionHash}`}>Probe transaction</a>
          </div>
        </Tile>
      )}
    </div>
  );
}
