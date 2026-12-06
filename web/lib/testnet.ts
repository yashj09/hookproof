import {
  createPublicClient, erc20Abi, fallback, getAddress, http, isAddress, parseAbi, parseAbiItem,
  type Address, type Hex,
} from "viem";
import { baseSepolia } from "viem/chains";
import deployment from "../data/base-sepolia.json" with { type: "json" };

// Everything on-chain-interactive runs on Base Sepolia. Mainnet reads stay in lib/chain.ts.
// Each address defaults to the bundled deployment and can be replaced by a NEXT_PUBLIC_TESTNET_* variable.
function address(override: string | undefined, bundled: string): Address {
  return getAddress(override && isAddress(override, { strict: false }) ? override : bundled);
}

export const testnet = {
  chain: baseSepolia,
  name: "Base Sepolia",
  rpcUrl: process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org",
  explorer: "https://sepolia.basescan.org",
  probeVerifier: address(process.env.NEXT_PUBLIC_TESTNET_PROBE_VERIFIER, deployment.probeVerifier),
  hookBond: address(process.env.NEXT_PUBLIC_TESTNET_HOOK_BOND, deployment.hookBond),
  checkedSwap: address(process.env.NEXT_PUBLIC_TESTNET_CHECKED_SWAP, deployment.checkedSwap),
  coreSimLens: address(process.env.NEXT_PUBLIC_TESTNET_CORESIM_LENS, "0xcB78a080Df2420CE94339eFFbCfcF3A3C7Ed775F"),
  quoter: address(process.env.NEXT_PUBLIC_TESTNET_QUOTER, deployment.quoter),
  poolManager: address(process.env.NEXT_PUBLIC_TESTNET_POOL_MANAGER, deployment.poolManager),
  universalRouter: getAddress(deployment.universalRouter),
};

export type DemoPoolId = keyof typeof deployment.pools;

// `built` is the one-chip summary of how each demo hook was written to behave; the live verdict is read from the chain.
type Built = { label: string; figure: string; tone: "match" | "loss" | "outline" };
const descriptions: Record<DemoPoolId, { name: string; behaviour: string; built: Built }> = {
  honest: {
    name: "Honest hook", behaviour: "Takes nothing from the swap. The control case.",
    built: { label: "Clean", figure: "0%", tone: "match" },
  },
  feeTaker: {
    name: "Fee taker", behaviour: "Keeps 3% of the output of every swap.",
    built: { label: "Costs 3%", figure: "3.00%", tone: "loss" },
  },
  routerOnly: {
    name: "Router only", behaviour: "Refuses every sender except Uniswap’s UniversalRouter.",
    built: { label: "Router only", figure: "Router only", tone: "outline" },
  },
  senderDiscriminator: {
    name: "Sender discriminator",
    behaviour: "Keeps 2% of the output unless the swap comes through UniversalRouter.",
    built: { label: "Sender-dependent", figure: "2.00%", tone: "loss" },
  },
};

export const demoPoolIds = ["honest", "feeTaker", "routerOnly", "senderDiscriminator"] as const satisfies readonly DemoPoolId[];

export const demoPools = demoPoolIds.map((id) => {
  const { currency0, currency1, fee, tickSpacing, hook, poolId } = deployment.pools[id];
  return {
    id,
    ...descriptions[id],
    poolId: poolId as Hex,
    key: {
      currency0: getAddress(currency0), currency1: getAddress(currency1), fee, tickSpacing, hooks: getAddress(hook),
    },
  };
});

export type DemoPool = (typeof demoPools)[number];

export function demoPool(id: string | null | undefined) {
  return demoPools.find((pool) => pool.id === id) ?? null;
}

export function demoPoolForHook(hook: string) {
  return demoPools.find((pool) => pool.key.hooks.toLowerCase() === hook.toLowerCase()) ?? null;
}

const tokenSymbols = Object.fromEntries(
  Object.entries(deployment.tokens).map(([symbol, token]) => [token.toLowerCase(), symbol]),
);

export const tokenSymbol = (token: string) => tokenSymbols[token.toLowerCase()] ?? null;

export function testnetReader() {
  return createPublicClient({
    chain: baseSepolia,
    transport: fallback(
      [...new Set([testnet.rpcUrl, "https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com"])]
        .map((url) => http(url, { timeout: 12_000 })),
      { retryCount: 2, retryDelay: 400 },
    ),
  });
}

export type TestnetClient = ReturnType<typeof testnetReader>;

export const demoTokenAbi = parseAbi(["function mint(address to, uint256 amount)"]);

export async function readDemoToken(client: TestnetClient, token: Address, blockNumber?: bigint) {
  const [decimals, symbol] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals", blockNumber }).catch(() => null),
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol", blockNumber }).catch(() => null),
  ]);
  return { address: token, decimals, symbol: symbol?.slice(0, 24) || tokenSymbol(token) };
}

export type DemoToken = Awaited<ReturnType<typeof readDemoToken>>;

export const verifierAbi = parseAbi([
  "struct Verdict { address hook; bytes32 poolId; uint64 blockNumber; uint32 probeId; bool zeroForOne; uint128 amountIn; uint128 quoterOut; uint128 routerOut; uint128 freshOut; uint128 actualOut; uint128 coreOut; int256 takeVsCore; uint16 takeBps; uint8 flags; }",
  "function verdictCount(address hook) view returns (uint256)",
  "function latest(address hook) view returns (Verdict)",
  "function proberOf(uint32 probeId) view returns (address)",
  "function pathFailures(uint32 probeId) view returns (uint8)",
  "function deliveredOut(uint32 probeId) view returns (uint128)",
  "function realPath(uint32 probeId) view returns (uint8)",
]);

const bondAbi = parseAbi([
  "function bonds(bytes32 poolId) view returns (address hook, address bonder, uint16 declaredTakeBps, uint64 withdrawAfter, uint256 amount)",
]);

const probed = parseAbiItem(
  "event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)",
);
const bondSlashed = parseAbiItem(
  "event BondSlashed(bytes32 indexed poolId, uint32 indexed probeId, address indexed prober, uint256 amount)",
);

// Mirrors contracts/src/Verdict.sol and ProbeVerifier.
export const flag = { senderDependent: 1, quoteMismatch: 2, costOverTolerance: 4, exceedsDeclared: 8 } as const;
export const refused = { quoter: 1, router: 2, fresh: 4 } as const;

async function readVerdict(client: TestnetClient, pool: DemoPool, snapshot: bigint) {
  const at = { address: testnet.probeVerifier, abi: verifierAbi, blockNumber: snapshot } as const;
  const hook = pool.key.hooks;
  const [count, verdict] = await Promise.all([
    client.readContract({ ...at, functionName: "verdictCount", args: [hook] }),
    client.readContract({ ...at, functionName: "latest", args: [hook] }),
  ]);
  if (count === 0n) return null;

  const { probeId, poolId, blockNumber } = verdict;
  const block = { fromBlock: blockNumber, toBlock: blockNumber, strict: true } as const;
  const [pathFailures, deliveredOut, realPath, prober, bond, probeLogs, slashLogs] = await Promise.all([
    client.readContract({ ...at, functionName: "pathFailures", args: [probeId] }),
    client.readContract({ ...at, functionName: "deliveredOut", args: [probeId] }),
    client.readContract({ ...at, functionName: "realPath", args: [probeId] }),
    client.readContract({ ...at, functionName: "proberOf", args: [probeId] }),
    client.readContract({
      address: testnet.hookBond, abi: bondAbi, functionName: "bonds", args: [poolId], blockNumber: snapshot,
    }),
    client.getLogs({
      address: testnet.probeVerifier, event: probed, args: { hook, poolId, probeId }, ...block,
    }).catch(() => []),
    // The verifier slashes inside the probe transaction, so the verdict's block holds the event.
    client.getLogs({
      address: testnet.hookBond, event: bondSlashed, args: { poolId, probeId }, ...block,
    }).catch(() => null),
  ]);

  return {
    ...verdict,
    verdictCount: count,
    pathFailures,
    deliveredOut,
    executedThrough: realPath === 1 ? "UniversalRouter" as const : "a fresh address" as const,
    prober,
    transactionHash: probeLogs.length === 1 ? probeLogs[0].transactionHash : null,
    bondSlashed: slashLogs === null ? null : slashLogs[0]?.args.amount ?? 0n,
    bondRemaining: bond[4],
    declaredCostBps: bond[4] > 0n ? bond[2] : null,
  };
}

export type DemoVerdict = NonNullable<Awaited<ReturnType<typeof readVerdict>>>;

export async function readDemoVerdicts(client: TestnetClient = testnetReader()) {
  const blockNumber = await client.getBlockNumber();
  const [verdicts, token0, token1] = await Promise.all([
    Promise.all(demoPools.map((pool) => readVerdict(client, pool, blockNumber))),
    readDemoToken(client, demoPools[0].key.currency0, blockNumber),
    readDemoToken(client, demoPools[0].key.currency1, blockNumber),
  ]);
  return {
    blockNumber,
    tokens: [token0, token1] as const,
    pools: demoPools.map((pool, index) => ({ pool, verdict: verdicts[index] })),
  };
}

export function refusedSenders(pathFailures: number) {
  return [
    pathFailures & refused.router ? "UniversalRouter" : null,
    pathFailures & refused.fresh ? "a fresh address" : null,
  ].filter((sender) => sender !== null);
}

const lensAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct SimResult { int256 amount0; int256 amount1; uint160 sqrtPriceX96After; int24 tickAfter; uint32 ticksCrossed; uint24 lpFee; uint24 protocolFee; }",
  "function simulate(PoolKey key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) view returns (SimResult)",
]);

const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);

const priceLimit = (zeroForOne: boolean) =>
  zeroForOne ? 4_295_128_740n : 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341n;

// The same swap against the same pool state with the hook left out, through the deployed CoreSimLens.
export async function rerunWithoutHook(
  client: TestnetClient, pool: DemoPool, zeroForOne: boolean, amountIn: bigint, blockNumber: bigint,
) {
  const result = await client.readContract({
    address: testnet.coreSimLens, abi: lensAbi, functionName: "simulate",
    args: [pool.key, zeroForOne, -amountIn, priceLimit(zeroForOne)], blockNumber,
  });
  return zeroForOne ? result.amount1 : result.amount0;
}

export async function quoteWithHook(
  client: TestnetClient, pool: DemoPool, zeroForOne: boolean, amountIn: bigint, blockNumber: bigint,
) {
  const { result } = await client.simulateContract({
    address: testnet.quoter, abi: quoterAbi, functionName: "quoteExactInputSingle",
    args: [{ poolKey: pool.key, zeroForOne, exactAmount: amountIn, hookData: "0x" }], blockNumber,
  });
  return result[0];
}

// Mirrors CheckedSwap._checkVerdict: what the contract will do with this pool and direction.
export async function checkedSwapGate(client: TestnetClient, pool: DemoPool, zeroForOne: boolean, blockNumber: bigint) {
  const at = { address: testnet.probeVerifier, abi: verifierAbi, blockNumber } as const;
  const verdict = await client.readContract({ ...at, functionName: "latest", args: [pool.key.hooks] });
  if ((verdict.flags & flag.senderDependent) === 0) return "clear" as const;
  const failures = await client.readContract({ ...at, functionName: "pathFailures", args: [verdict.probeId] });
  const routerOnly = verdict.poolId === pool.poolId && verdict.zeroForOne === zeroForOne &&
    (failures & (refused.router | refused.fresh)) === refused.fresh;
  return routerOnly ? "router-only" as const : "refused" as const;
}
