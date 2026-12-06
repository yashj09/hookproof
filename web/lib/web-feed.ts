import "server-only";

import { zeroAddress, type Address, type Hex } from "viem";
import decimals from "@/data/token-decimals.json";
import feed from "@/data/web-feed.json";
import { shortAddress } from "@/lib/format";
import type { PoolKey } from "@/lib/pool-manager";

// Fields used by the web app from agent/src/feed.ts. Keep the web build self-contained.
export type FeedDirection = {
  zeroForOne: boolean;
  amountIn: string;
  coreOut: string | null;
  quoterOut: string | null;
  paths: Record<string, string | null>;
  gapBps: number | null;
  refusalReason: string | null;
};

export type FeedProbe = {
  mode: "dry-run" | "live";
  time: string;
  outcome: "verdict" | "refused";
  zeroForOne: boolean;
  txHash: Hex | null;
  takeBps: number | null;
};

type FeedOutcome = "same for all" | "router only" | "some senders refused" | "amounts differ by sender" | "refused";

export type FeedPool = {
  poolId: Hex;
  key: PoolKey;
  symbols: [string | null, string | null];
  routerSwaps30d: number;
  settlerSwaps30d: number;
  prescreen: null | {
    block: number;
    outcome: FeedOutcome;
    directions: FeedDirection[];
  };
  latestProbe: FeedProbe | null;
};

type WebFeed = {
  window: { days: number; fromBlock: number; toBlock: number; fromTime: string; toTime: string };
  prescreenBlock: number | null;
  pools: FeedPool[];
};

export const webFeed = feed as unknown as WebFeed;
export const swapCount = (pool: FeedPool) => pool.routerSwaps30d + pool.settlerSwaps30d;
export const hookedPools = webFeed.pools.toSorted((a, b) => swapCount(b) - swapCount(a));

export const outcomeLabels: Record<FeedOutcome, string> = {
  "same for all": "Anyone",
  "router only": "UniversalRouter only",
  "some senders refused": "Some senders refused",
  "amounts differ by sender": "Amounts differ by sender",
  refused: "Nobody could swap",
};

// The pool's hook cost in basis points: the larger of its two measured directions, null when neither completed.
export function poolCostBps(pool: FeedPool) {
  const gaps = pool.prescreen?.directions.flatMap(({ gapBps }) => gapBps === null ? [] : [gapBps]) ?? [];
  return gaps.length ? Math.max(...gaps) : null;
}

export const poolsByCost = hookedPools.toSorted((a, b) => (poolCostBps(b) ?? -1) - (poolCostBps(a) ?? -1));

export type FeedToken = { symbol: string; decimals: number | null };

export function directionTokens(pool: FeedPool, zeroForOne: boolean) {
  const symbols = poolTokens(pool);
  const token = (index: 0 | 1): FeedToken => ({
    symbol: symbols[index],
    decimals: (decimals as Record<string, number>)[(index ? pool.key.currency1 : pool.key.currency0).toLowerCase()] ?? null,
  });
  return zeroForOne ? { input: token(0), output: token(1) } : { input: token(1), output: token(0) };
}

// How the tested senders fared in one direction: who completed, who was refused, and whether they all received the same.
export function senderResults({ paths }: FeedDirection) {
  const entries = Object.entries(paths);
  const completed = entries.flatMap(([path, output]) => output === null ? [] : [{ path, output }]);
  return {
    total: entries.length,
    completed,
    refused: entries.flatMap(([path, output]) => output === null ? [path] : []),
    uniform: completed.length > 0 && completed.every(({ output }) => output === completed[0].output),
  };
}

export function poolsForHook(address: Address) {
  return hookedPools.filter(({ key }) => key.hooks.toLowerCase() === address.toLowerCase());
}

export function poolTokens({ key, symbols }: FeedPool) {
  const label = (symbol: string | null, currency: Address) =>
    symbol || (currency === zeroAddress ? "ETH" : shortAddress(currency));
  return [label(symbols[0], key.currency0), label(symbols[1], key.currency1)] as const;
}

export function directionLabel(pool: FeedPool, zeroForOne: boolean) {
  const [token0, token1] = poolTokens(pool);
  return zeroForOne ? `${token0} to ${token1}` : `${token1} to ${token0}`;
}

export function takeOverOnePercent(pool: FeedPool) {
  let largest = 0;
  for (const { coreOut, paths } of pool.prescreen?.directions ?? []) {
    const core = BigInt(coreOut ?? "0");
    if (core <= 0n) continue;
    for (const output of Object.values(paths)) {
      if (output === null) continue;
      const shortfall = core - BigInt(output);
      if (shortfall * 100n > core) {
        largest = Math.max(largest, Number(shortfall) / Number(core));
      }
    }
  }
  return largest;
}

export function routerMatchesHookless(pool: FeedPool) {
  const comparisons = pool.prescreen?.directions.flatMap(({ coreOut, paths }) =>
    Object.entries(paths).flatMap(([path, output]) =>
      path.startsWith("UniversalRouter") && output !== null ? [output === coreOut] : [],
    ),
  ) ?? [];
  return comparisons.length > 0 && comparisons.every(Boolean);
}

export function pathGapBps(coreOut: string | null, pathOut: string | null) {
  const core = BigInt(coreOut ?? "0");
  if (core <= 0n || pathOut === null) return null;
  return Number((core - BigInt(pathOut)) * 1_000_000n / core) / 100;
}
