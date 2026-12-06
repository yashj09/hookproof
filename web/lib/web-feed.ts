import "server-only";

import { zeroAddress, type Address, type Hex } from "viem";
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
export const routedFlow = (pool: FeedPool) => pool.routerSwaps30d + pool.settlerSwaps30d;
export const hookedPools = webFeed.pools.toSorted((a, b) => routedFlow(b) - routedFlow(a));

export const outcomeLabels: Record<FeedOutcome, string> = {
  "same for all": "same for all",
  "router only": "router only",
  "some senders refused": "some senders refused",
  "amounts differ by sender": "amounts differ by sender",
  refused: "nobody could swap",
};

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
  return zeroForOne ? `${token0} → ${token1}` : `${token1} → ${token0}`;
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
