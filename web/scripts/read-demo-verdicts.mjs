// Prints the live verdict of each demo hook from Base Sepolia through the same code the site uses.
// Run with: node scripts/read-demo-verdicts.mjs
import { formatUnits } from "viem";
import { readDemoVerdicts, refusedSenders, testnet } from "../lib/testnet.ts";

const { blockNumber, tokens, pools } = await readDemoVerdicts();
console.log(`${testnet.name} (chain ${testnet.chain.id}) at block ${blockNumber}, ProbeVerifier ${testnet.probeVerifier}`);

for (const { pool, verdict } of pools) {
  console.log(`\n${pool.name} (${pool.id})  hook ${pool.key.hooks}`);
  if (!verdict) {
    console.log("  no verdict yet");
    continue;
  }
  const output = tokens[verdict.zeroForOne ? 1 : 0];
  const input = tokens[verdict.zeroForOne ? 0 : 1];
  const amount = (value, token) => `${formatUnits(value, token.decimals ?? 0)} ${token.symbol ?? "raw units"}`;
  const senders = refusedSenders(verdict.pathFailures);
  console.log(`  probe ${verdict.probeId} at block ${verdict.blockNumber}, tx ${verdict.transactionHash ?? "unknown"}`);
  console.log(`  swapped          ${amount(verdict.amountIn, input)}`);
  console.log(`  expected         ${amount(verdict.coreOut, output)} (re-run without the hook)`);
  console.log(`  received         ${amount(verdict.deliveredOut, output)}`);
  console.log(`  hook cost        ${(verdict.takeBps / 100).toFixed(2)}% (${verdict.takeBps} bps), flags ${verdict.flags}`);
  console.log(`  senders refused  ${senders.length ? senders.join(", ") : "none"}`);
  console.log(`  executed through ${verdict.executedThrough}`);
  console.log(`  bond slashed     ${verdict.bondSlashed === null ? "unknown" : verdict.bondSlashed > 0n ? `yes, ${formatUnits(verdict.bondSlashed, 18)} ETH` : "no"}`);
}
