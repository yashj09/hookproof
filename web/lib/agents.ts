import "server-only";

import { formatEther, getAddress, isAddress, parseAbi, type Address, type Hex } from "viem";
import { listAgents, probedEvent, readAgentRecord } from "../../ens/gateway/agents";
import deployment from "@/data/base-sepolia.json";
import { shortAddress } from "@/lib/format";
import { demoPools, testnet, testnetReader } from "@/lib/testnet";

const startBlock = 68_172_000n;
const client = testnetReader();
const bundled = deployment as typeof deployment & { probeBounty?: string; predictionBook?: string };

function optionalAddress(...values: (string | undefined)[]) {
  const address = values.find((value) => value && isAddress(value, { strict: false }));
  return address ? getAddress(address) : undefined;
}

const probeBounty = optionalAddress(process.env.NEXT_PUBLIC_TESTNET_PROBE_BOUNTY, bundled.probeBounty);
const predictionBook = optionalAddress(process.env.NEXT_PUBLIC_TESTNET_PREDICTION_BOOK, bundled.predictionBook);
const addresses = {
  probeVerifier: testnet.probeVerifier,
  hookBond: testnet.hookBond,
  probeBounty,
  predictionBook,
  fromBlock: startBlock,
};

const bountyAbi = parseAbi([
  "function bountyCount() view returns (uint256)",
  "function bounties(uint256 id) view returns (address poster, uint96 amount, uint64 postedBlock, bool open)",
  "function poolOf(uint256 id) view returns (bytes32)",
]);

export function agentName(address: Address) {
  return `${address.toLowerCase()}.prober.hookproof.eth`;
}

export function shortAgentName(address: Address) {
  return `${shortAddress(address.toLowerCase())}.prober.hookproof.eth`;
}

export function poolName(poolId: Hex) {
  return demoPools.find((pool) => pool.poolId.toLowerCase() === poolId.toLowerCase())?.name ?? `Pool ${shortAddress(poolId)}`;
}

export function ethAmount(wei: bigint | string) {
  return `${formatEther(BigInt(wei))} ETH`;
}

export function errorBps(value: number | null) {
  return value === null ? "—" : `${Number(value.toFixed(2))} bps`;
}

export async function readLeaderboard() {
  const agents = await listAgents(client, addresses);
  return agents.sort((a, b) => b.probes - a.probes ||
    (a.meanErrorBps ?? Infinity) - (b.meanErrorBps ?? Infinity) ||
    a.address.localeCompare(b.address));
}

export async function readOpenBounties() {
  if (!probeBounty) return [];
  const blockNumber = await client.getBlockNumber();
  const call = { address: probeBounty, abi: bountyAbi, blockNumber } as const;
  const count = await client.readContract({ ...call, functionName: "bountyCount" });
  const open = [];
  for (let end = count; end > 0n;) {
    const batchSize = Number(end < 24n ? end : 24n);
    const batch = await Promise.all(Array.from({ length: batchSize }, async (_, index) => {
      const id = end - BigInt(index) - 1n;
      const args = [id] as const;
      const [, amount, postedBlock, isOpen] = await client.readContract({ ...call, functionName: "bounties", args });
      if (!isOpen) return null;
      const poolId = await client.readContract({ ...call, functionName: "poolOf", args });
      return { id, amount, postedBlock, poolId };
    }));
    for (const bounty of batch) if (bounty) open.push(bounty);
    end -= BigInt(batchSize);
  }
  return open;
}

export function readAgent(address: Address) {
  return readAgentRecord(client, addresses, address);
}

export async function readAgentProbes(address: Address) {
  const head = await client.getBlockNumber();
  const probes = [];
  let range = 50_000n;
  for (let fromBlock = startBlock; fromBlock <= head;) {
    const toBlock = fromBlock + range - 1n < head ? fromBlock + range - 1n : head;
    const logs = await client.getLogs({
      address: testnet.probeVerifier, event: probedEvent, fromBlock, toBlock, strict: true,
    }).catch((error: unknown) => {
      if (range > 1n && error instanceof Error && /block range|limited to.*range|query returned more than/i.test(error.message)) {
        range /= 2n;
        return null;
      }
      throw error;
    });
    if (!logs) continue;
    probes.push(...logs.filter((log) => log.args.prober.toLowerCase() === address.toLowerCase()));
    fromBlock = toBlock + 1n;
  }
  return probes.sort((a, b) => b.args.probeId - a.args.probeId);
}

export async function readProbe(probeId: number, block: bigint) {
  const [probe] = await client.getLogs({
    address: testnet.probeVerifier,
    event: probedEvent,
    args: { probeId },
    fromBlock: block,
    toBlock: block,
    strict: true,
  });
  return probe;
}
