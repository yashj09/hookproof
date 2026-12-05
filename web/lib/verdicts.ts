import "server-only";

import { getAddress, isAddress, parseAbi, parseAbiItem, zeroAddress, type Abi, type Address } from "viem";
import { baseReader, type BaseClient } from "@/lib/chain";

const historyAbi = parseAbi([
  "function verdictCount(address hook) view returns (uint256)",
  "function verdicts(address hook, uint256 index) view returns (address hook, bytes32 poolId, uint64 blockNumber, uint32 probeId, bool zeroForOne, uint128 amountIn, uint128 quoterOut, uint128 routerOut, uint128 freshOut, uint128 actualOut, uint128 coreOut, int256 takeVsCore, uint16 takeBps, uint8 flags)",
]);

const artifactAbi = JSON.parse(process.env.PROBE_VERIFIER_ABI ?? "[]") as Abi;
const registryAbi = historyAbi.map((view) => artifactAbi.find(
  (entry) => entry.type === "function" && entry.name === view.name,
) ?? view) as unknown as typeof historyAbi;

const probed = parseAbiItem(
  "event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)",
);

async function optionalView(
  client: BaseClient,
  address: Address,
  blockNumber: bigint,
  probeId: number,
  view: "pathFailures" | "deliveredOut",
) {
  const entry = artifactAbi.find((entry) => entry.type === "function" && entry.name === view);
  if (!entry) return null;
  // The configured deployment may be older than the artifact installed at build time.
  const value = await client.readContract({
    address, blockNumber, abi: [entry], functionName: view, args: [probeId],
  }).catch(() => null);
  return typeof value === "bigint" || typeof value === "number" ? value : null;
}

async function readProbe(client: BaseClient, address: Address, hook: Address, snapshot: bigint, index: bigint) {
  const [, poolId, blockNumber, probeId, , amountIn, quoterOut, routerOut, freshOut,
    actualOut, coreOut, takeVsCore, takeBps, flags] = await client.readContract({
    address, blockNumber: snapshot, abi: registryAbi, functionName: "verdicts", args: [hook, index],
  });

  const [pathFailures, deliveredOut, logs] = await Promise.all([
    optionalView(client, address, snapshot, probeId, "pathFailures"),
    optionalView(client, address, snapshot, probeId, "deliveredOut"),
    client.getLogs({
      address, event: probed, args: { hook, poolId, probeId },
      fromBlock: blockNumber, toBlock: blockNumber, strict: true,
    }).catch(() => []),
  ]);

  return {
    poolId, blockNumber, probeId, amountIn, quoterOut, routerOut, freshOut, actualOut, coreOut,
    takeVsCore, takeBps, flags, pathFailures: pathFailures === null ? null : Number(pathFailures),
    deliveredOut, transactionHash: logs.length === 1 ? logs[0].transactionHash : null,
  };
}

export type Probe = Awaited<ReturnType<typeof readProbe>>;

export async function readVerdicts(hook: Address) {
  const configured = process.env.PROBE_VERIFIER_ADDRESS;
  if (!configured) return { status: "unconfigured" as const };
  if (!isAddress(configured, { strict: false }) || configured === zeroAddress) {
    return { status: "invalid" as const };
  }
  const registry = getAddress(configured);

  try {
    const client = await baseReader();
    const blockNumber = await client.getBlockNumber();
    const count = await client.readContract({
      address: registry, blockNumber, abi: registryAbi, functionName: "verdictCount", args: [hook],
    });
    const probes: Probe[] = [];
    for (let end = count; end > 0n;) {
      const batch = [];
      for (let i = 0; i < 8 && end > 0n; i++) {
        batch.push(readProbe(client, registry, hook, blockNumber, --end));
      }
      probes.push(...await Promise.all(batch));
    }
    return { status: "ready" as const, registry, probes };
  } catch {
    return { status: "unavailable" as const };
  }
}
