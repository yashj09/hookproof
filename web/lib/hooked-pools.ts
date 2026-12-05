import "server-only";

import type { Address, Hash } from "viem";
import pools from "@/data/hooked-pools.json";
import type { PoolKey } from "@/lib/pool-manager";

type HookedPool = {
  poolId: Hash;
  key: PoolKey;
  hookPermissions: string[];
  routerSwaps30d: number;
  settlerSwaps30d: number;
  otherSenders30d: number;
  volumeUsd30d: number | null;
};

export const hookedPools = (pools as HookedPool[]).toSorted((a, b) =>
  (b.routerSwaps30d + b.settlerSwaps30d) - (a.routerSwaps30d + a.settlerSwaps30d),
);

export function poolsForHook(address: Address) {
  return hookedPools.filter(({ key }) => key.hooks.toLowerCase() === address.toLowerCase());
}
