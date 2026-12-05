import "server-only";

import { getAddress, parseAbi, type Hex } from "viem";
import type { BaseClient } from "@/lib/chain";
import type { PoolKey } from "@/lib/pool-manager";

const lensAddress = getAddress("0x00000000000000000000000000000000c0de51a1");
const lensAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct SimResult { int256 amount0; int256 amount1; uint160 sqrtPriceX96After; int24 tickAfter; uint32 ticksCrossed; uint24 lpFee; uint24 protocolFee; }",
  "function simulate(PoolKey key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) view returns (SimResult)",
]);

export async function simulateCore(
  client: BaseClient, key: PoolKey, zeroForOne: boolean, amountIn: bigint, blockNumber: bigint,
) {
  const bytecode = process.env.CORESIM_RUNTIME as Hex | undefined;
  if (!bytecode) return null;
  const result = await client.readContract({
    address: lensAddress,
    abi: lensAbi,
    functionName: "simulate",
    args: [key, zeroForOne, -amountIn, zeroForOne ? 4_295_128_740n : 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_341n],
    blockNumber,
    stateOverride: [{ address: lensAddress, code: bytecode }],
  });
  return {
    coreInput: zeroForOne ? result.amount0 : result.amount1,
    coreOutput: zeroForOne ? result.amount1 : result.amount0,
  };
}

type Take =
  | { status: "pending" | "unavailable" }
  | { status: "simulated"; coreOutput: bigint; outputGap: bigint; takeBps: bigint };

export async function readCoreTake(
  client: BaseClient,
  { key, zeroForOne, netInput, actualOutput, blockNumber }: {
    key: PoolKey;
    zeroForOne: boolean;
    netInput: bigint;
    actualOutput: bigint;
    blockNumber: bigint;
  },
): Promise<Take> {
  try {
    const result = await simulateCore(client, key, zeroForOne, netInput, blockNumber - 1n);
    if (!result) return { status: "pending" };
    const { coreInput, coreOutput } = result;
    if (coreInput !== -netInput || coreOutput <= 0n) return { status: "unavailable" };
    const outputGap = coreOutput - actualOutput;
    return { status: "simulated", coreOutput, outputGap, takeBps: outputGap * 10_000n / coreOutput };
  } catch {
    return { status: "unavailable" };
  }
}
