import { formatEther } from "viem";
import { Comparison, matches, type Token } from "@/components/receipt";
import { SenderTable } from "@/components/sender-table";
import { Badge } from "@/components/ui/badge";
import { numberFormat } from "@/lib/format";
import { costPercent } from "@/lib/format";
import { flag, refused, refusedSenders, testnet, type DemoToken, type DemoVerdict } from "@/lib/testnet";

export const testnetLabel = "Base Sepolia testnet demo, our own demo hooks";

export function verdictTokens(verdict: DemoVerdict, tokens: readonly [DemoToken, DemoToken]) {
  return verdict.zeroForOne ? { input: tokens[0], output: tokens[1] } : { input: tokens[1], output: tokens[0] };
}

// The on-chain verdict in one sentence, built only from what ProbeVerifier stored.
export function verdictSentence(verdict: DemoVerdict) {
  const cost = costPercent(verdict.takeBps);
  const senders = refusedSenders(verdict.pathFailures);
  const result = matches(verdict.takeBps)
    ? "returned exactly what the same swap without it returns"
    : `returned ${cost} less than the same swap without it`;
  if (senders.length === 2) return "This hook refused both senders we tried.";
  if (senders.length === 1) return `This hook refused ${senders[0]}, and through ${verdict.executedThrough} it ${result}.`;
  if (verdict.flags & flag.senderDependent) return `This hook ${result}, and gave UniversalRouter a different amount.`;
  return `This hook ${result}, for both senders we tried.`;
}

function costOf(expected: bigint, output: bigint) {
  return expected > 0n ? Number((expected - output) * 1_000_000n / expected) / 100 : null;
}

export function VerdictStatus({ verdict }: { verdict: DemoVerdict }) {
  return (
    <ul className="flex flex-wrap gap-2">
      <li><Badge variant={matches(verdict.takeBps) ? "match" : "loss"}>{matches(verdict.takeBps) ? "No hook cost" : `Costs ${costPercent(verdict.takeBps)}`}</Badge></li>
      {(verdict.flags & flag.senderDependent) !== 0 && <li><Badge variant="outline">Treats senders differently</Badge></li>}
      {verdict.bondSlashed !== null && verdict.bondSlashed > 0n && (
        <li><Badge variant="loss">Bond slashed, <span className="measured">{formatEther(verdict.bondSlashed)} ETH</span></Badge></li>
      )}
      {verdict.bondSlashed === 0n && verdict.bondRemaining > 0n && (
        <li><Badge variant="outline">Bond intact, <span className="measured">{formatEther(verdict.bondRemaining)} ETH</span></Badge></li>
      )}
    </ul>
  );
}

export function VerdictReceipt({ verdict, tokens, animate }: {
  verdict: DemoVerdict;
  tokens: readonly [DemoToken, DemoToken];
  animate?: boolean;
}) {
  const { input, output } = verdictTokens(verdict, tokens) as { input: Token; output: Token };
  const failed = (bit: number) => (verdict.pathFailures & bit) !== 0;
  const rows = [
    { sender: "UniversalRouter", output: failed(refused.router) ? null : verdict.routerOut },
    { sender: "A fresh address", output: failed(refused.fresh) ? null : verdict.freshOut },
    { sender: "V4Quoter (quote only)", output: failed(refused.quoter) ? null : verdict.quoterOut, missing: "Quote failed" },
  ].map((row) => ({ ...row, costBps: row.output === null ? null : costOf(verdict.coreOut, row.output) }));

  return (
    <div className="panel overflow-hidden">
      <Comparison
        input={input} output={output} amountIn={verdict.amountIn} expected={verdict.coreOut} received={verdict.deliveredOut}
        receivedNote={`executed through ${verdict.executedThrough}`} costBps={verdict.takeBps} animate={animate}
      />
      <div className="border-t">
        <SenderTable label="What each sender was offered" rows={rows} token={output} />
      </div>
      <p className="border-t bg-sunken px-4 py-3 text-sm text-muted-foreground sm:px-5">
        Verdict <span className="measured">{verdict.probeId}</span> recorded at {testnet.name} block{" "}
        <a className="link measured text-foreground" href={`${testnet.explorer}/block/${verdict.blockNumber}`}>{numberFormat.format(verdict.blockNumber)}</a>
        {verdict.transactionHash && <>, in <a className="link text-foreground" href={`${testnet.explorer}/tx/${verdict.transactionHash}`}>this transaction</a></>}.
      </p>
    </div>
  );
}

