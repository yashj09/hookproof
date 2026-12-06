import { BaseError, formatEther, type Address } from "viem";
import { readAgentRecord, listAgents } from "../../ens/gateway/agents";
import feed from "../../web/data/web-feed.json" with { type: "json" };
import { bountyAbi, lensAbi, probed, quoterAbi, verifierAbi } from "./abi";
import { addressLink, blockLink, config, ensClient, txLink, type baseClient } from "./config";

export type Reader = ReturnType<typeof baseClient>;
export type Config = ReturnType<typeof config>;
export type Pool = Config["pools"][number];

const names = ["Senders were treated differently", "Quoter output differed from execution",
  "Execution delivered less than the hookless re-run", "Cost exceeded the declared limit"];
const paths = ["V4Quoter", "UniversalRouter", "fresh proxy"];
const flagNames = (bitmap: number, labels: string[]) => labels.filter((_, i) => bitmap & (1 << i));
const resolver = "0x24e1d8e068620b647ca097f961a61055f4f42d72";
const ensKeys = ["hookproof.verdict", "hookproof.takeBps", "hookproof.flags", "hookproof.probeTx", "hookproof.baseBlock", "url"] as const;

export const poolById = (cfg: Config, id: string) => cfg.pools.find((pool) =>
  [pool.id, pool.poolId, pool.key.hooks].some((key) => key.toLowerCase() === id.toLowerCase()),
);

export function requirePool(cfg: Config, id: string) {
  const pool = poolById(cfg, id);
  if (!pool) throw new Error("Unknown Base Sepolia demo pool. Use list_pools to get a pool name or ID.");
  return pool;
}

export function mainnetPools(limit: number) {
  const pools = feed.pools.flatMap((pool) => {
    const costs = pool.prescreen?.directions.flatMap(({ gapBps }) => gapBps === null ? [] : [gapBps]);
    if (!costs?.length) return [];
    return [{
      poolId: pool.poolId, key: pool.key, symbols: pool.symbols, costBps: Math.max(...costs),
      measurements: pool.prescreen, hookExplorerUrl: `https://basescan.org/address/${pool.key.hooks}`,
    }];
  });
  return {
    network: "base-mainnet", chainId: 8453, source: "Bundled historical eth_call measurements",
    generatedAt: feed.generatedAt, pools: pools.sort((a, b) => b.costBps - a.costBps).slice(0, limit),
  };
}

export async function latestVerdict(reader: Reader, cfg: Config, hook: Address, blockNumber?: bigint) {
  const at = { address: cfg.addresses.probeVerifier, abi: verifierAbi, blockNumber } as const;
  const verdict = await reader.readContract({ ...at, functionName: "latest", args: [hook] });
  if (verdict.probeId === 0) return null;
  const [count, detail] = await Promise.all([
    reader.readContract({ ...at, functionName: "verdictCount", args: [hook] }),
    verdictDetails(reader, cfg, verdict.probeId, blockNumber),
  ]);
  return { ...verdict, ...detail, verdictIndex: count - 1n, blockExplorerUrl: blockLink(verdict.blockNumber) };
}

export async function verdictDetails(reader: Reader, cfg: Config, probeId: number, blockNumber?: bigint) {
  const at = { address: cfg.addresses.probeVerifier, abi: verifierAbi, blockNumber, args: [probeId] } as const;
  const [pathFailures, realPath, deliveredOut] = await Promise.all([
    reader.readContract({ ...at, functionName: "pathFailures" }),
    reader.readContract({ ...at, functionName: "realPath" }),
    reader.readContract({ ...at, functionName: "deliveredOut" }),
  ]);
  return {
    pathFailures, failedPaths: flagNames(pathFailures, paths), deliveredOut,
    executedThrough: realPath === 0 ? "fresh proxy" : realPath === 1 ? "UniversalRouter" : "unknown",
  };
}

export async function findVerdict(reader: Reader, cfg: Config, hook: Address, probeId: number, blockNumber: bigint) {
  const at = { address: cfg.addresses.probeVerifier, abi: verifierAbi, blockNumber, args: [hook] } as const;
  let lo = 0n;
  let hi = await reader.readContract({ ...at, functionName: "verdictCount" });
  // Probe IDs increase globally, including across multiple probes in the same block.
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    const verdict = await reader.readContract({ ...at, functionName: "verdicts", args: [hook, mid] });
    if (verdict.probeId === probeId) {
      return { ...verdict, ...await verdictDetails(reader, cfg, probeId, blockNumber), verdictIndex: mid,
        flagDescriptions: flagNames(verdict.flags, names) };
    }
    if (verdict.probeId < probeId) lo = mid + 1n;
    else hi = mid;
  }
  return null;
}

export async function getVerdict(reader: Reader, cfg: Config, hook: Address, blockNumber: bigint) {
  const verdict = await latestVerdict(reader, cfg, hook, blockNumber);
  if (!verdict) return null;
  const logs = await reader.getLogs({
    address: cfg.addresses.probeVerifier, event: probed, args: { hook, probeId: verdict.probeId },
    fromBlock: verdict.blockNumber, toBlock: verdict.blockNumber, strict: true,
  }).catch(() => []);
  const hash = logs[0]?.transactionHash;
  return {
    ...verdict, flagDescriptions: flagNames(verdict.flags, names), prober: logs[0]?.args.prober ?? null,
    txHash: hash ?? null, txExplorerUrl: hash ? txLink(hash) : null,
  };
}

export async function quoteCost(reader: Reader, cfg: Config, pool: Pool, zeroForOne: boolean, amountIn: bigint) {
  const blockNumber = await reader.getBlockNumber();
  const priceLimit = zeroForOne ? 4_295_128_740n : 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341n;
  const [core, quote] = await Promise.all([
    reader.readContract({
      address: cfg.coreSimLens, abi: lensAbi, functionName: "simulate",
      args: [pool.key, zeroForOne, -amountIn, priceLimit], blockNumber,
    }),
    reader.simulateContract({
      address: cfg.quoter, abi: quoterAbi, functionName: "quoteExactInputSingle",
      args: [{ poolKey: pool.key, zeroForOne, exactAmount: amountIn, hookData: "0x" }], blockNumber,
    }).then(({ result }) => ({ out: result[0], error: null }), (error: unknown) => ({
      out: null, error: error instanceof BaseError ? error.shortMessage : "V4Quoter call failed",
    })),
  ]);
  const coreOut = zeroForOne ? core.amount1 : core.amount0;
  const coreFilled = (zeroForOne ? core.amount0 : core.amount1) === -amountIn;
  const gap = quote.out === null ? null : coreOut - quote.out;
  const costBps = coreFilled && coreOut > 0n && gap !== null ? Number(gap * 1_000_000n / coreOut) / 100 : null;
  return {
    network: "base-sepolia", chainId: 84532, poolId: pool.poolId, zeroForOne, amountIn, coreOut, coreFilled,
    quoterOut: quote.out, quoteError: quote.error, costBps, costPercent: costBps !== null ? costBps / 100 : null,
    blockNumber, blockExplorerUrl: blockLink(blockNumber), hookExplorerUrl: pool.hookExplorerUrl,
    quoterExplorerUrl: addressLink(cfg.quoter), lensExplorerUrl: addressLink(cfg.coreSimLens),
  };
}

async function readEns(hook: Address, keys: readonly (typeof ensKeys)[number][]) {
  const name = `${hook.toLowerCase()}.hookproof.eth`;
  const results = await Promise.allSettled(keys.map((key) =>
    ensClient.getEnsText({ name, key, universalResolverAddress: resolver }),
  ));
  const records = Object.fromEntries(results.map((entry, i) =>
    [keys[i], entry.status === "fulfilled" ? entry.value : null],
  ));
  return {
    name, network: "sepolia", chainId: 11155111, records,
    unavailableKeys: keys.filter((key) => !records[key]),
    resolverExplorerUrl: `https://sepolia.etherscan.io/address/${resolver}`,
  };
}

export const resolveHookEns = (hook: Address) => readEns(hook, ensKeys);

export async function swapWarnings(reader: Reader, cfg: Config, hook: Address, maxCostBps: number) {
  const [ens, chain] = await Promise.all([
    readEns(hook, ["hookproof.verdict", "hookproof.flags", "hookproof.takeBps"]),
    reader.readContract({ address: cfg.addresses.probeVerifier, abi: verifierAbi, functionName: "latest", args: [hook] }),
  ]);
  const warnings: string[] = [];
  const blocking: string[] = [];
  let record: { flags?: unknown; takeBps?: unknown; chainId?: unknown; registry?: unknown } | null = null;
  try {
    record = JSON.parse(ens.records["hookproof.verdict"] ?? "null");
  } catch {
    // A gateway may expose the scalar text records independently.
  }
  const numeric = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 ? v :
      typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : null;
  const flags = numeric(record?.flags) ?? numeric(ens.records["hookproof.flags"]);
  const takeBps = numeric(record?.takeBps) ?? numeric(ens.records["hookproof.takeBps"]);
  if (flags === null || takeBps === null) warnings.push("ENS flags or cost unavailable. The Base Sepolia registry was also checked.");
  if (record?.chainId !== undefined && record.chainId !== 84532) warnings.push("ENS verdict names a different chain.");
  if (typeof record?.registry === "string" &&
    record.registry.toLowerCase() !== cfg.addresses.probeVerifier.toLowerCase()) warnings.push("ENS verdict names a different registry.");
  if (flags !== null && flags & 1) blocking.push("ENS verdict reports sender discrimination.");
  if (takeBps !== null && takeBps > maxCostBps) {
    blocking.push(`ENS verdict recorded ${takeBps} bps, above the requested ${maxCostBps} bps limit.`);
  }
  if (chain.flags & 1) blocking.push("Base Sepolia verdict reports sender discrimination. CheckedSwap may still refuse on-chain.");
  if (chain.probeId === 0) warnings.push("Base Sepolia has no recorded probe for this hook.");
  if (chain.takeBps > maxCostBps) {
    blocking.push(`Base Sepolia verdict recorded ${chain.takeBps} bps, above the requested ${maxCostBps} bps limit.`);
  }
  return { ens, requiresAcknowledgement: blocking.length > 0, warnings: [...blocking, ...warnings] };
}

export async function agentRecord(reader: Reader, cfg: Config, agent: Address) {
  const record = await readAgentRecord(reader, cfg.addresses, agent);
  return { ...record, explorerUrl: addressLink(agent) };
}

export async function agentList(reader: Reader, cfg: Config, limit: number) {
  const agents = await listAgents(reader, cfg.addresses);
  return agents.sort((a, b) => b.probes - a.probes || (a.meanErrorBps ?? Infinity) - (b.meanErrorBps ?? Infinity))
    .slice(0, limit).map((agent) => ({ ...agent, explorerUrl: addressLink(agent.address) }));
}

export async function openBounties(reader: Reader, cfg: Config, limit: number, offset: bigint) {
  const address = cfg.addresses.probeBounty;
  if (!address) return { available: false, reason: "ProbeBounty address is not configured.", bounties: [] };
  const blockNumber = await reader.getBlockNumber();
  const at = { address, abi: bountyAbi, blockNumber } as const;
  const count = await reader.readContract({ ...at, functionName: "bountyCount" });
  const stop = offset + BigInt(limit) < count ? offset + BigInt(limit) : count;
  const ids = Array.from({ length: stop > offset ? Number(stop - offset) : 0 }, (_, i) => offset + BigInt(i));
  const bounties = (await Promise.all(ids.map(async (bountyId) => {
    const [poster, amountWei, postedBlock, open] = await reader.readContract({ ...at, functionName: "bounties", args: [bountyId] });
    if (!open) return null;
    const poolId = await reader.readContract({ ...at, functionName: "poolOf", args: [bountyId] });
    const pool = poolById(cfg, poolId);
    return {
      bountyId, poolId, pool: pool?.id ?? null, hook: pool?.key.hooks ?? null,
      poster, posterExplorerUrl: addressLink(poster), amountWei, amountEth: formatEther(amountWei), postedBlock,
    };
  }))).filter((bounty) => bounty !== null);
  return { available: true, bounties, blockNumber, nextOffset: stop < count ? stop : null, explorerUrl: addressLink(address) };
}
