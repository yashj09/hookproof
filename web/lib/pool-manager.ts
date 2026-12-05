import "server-only";

import { encodeAbiParameters, keccak256, parseAbi, parseAbiItem, parseAbiParameters, slice, type Address, type Hash } from "viem";
import type { BaseClient } from "@/lib/chain";

export const poolManager = "0x498581fF718922c3f8e6A244956aF099B2652b2b";
const stateView = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
const positionManager = "0x7c5f5a4bbd8fd63184577525326123b519429bdc";

export const swapEvent = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
);

const initializeEvent = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);

const slot0Abi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

const positionManagerAbi = parseAbi([
  "function poolKeys(bytes25 poolId) view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)",
]);
export const poolKeyParameters = parseAbiParameters("address, address, uint24, int24, address");

export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

export async function readPoolKey(client: BaseClient, id: Hash, swapBlock: bigint): Promise<PoolKey> {
  const key = await client.readContract({
    address: positionManager, abi: positionManagerAbi, functionName: "poolKeys", args: [slice(id, 0, 25)],
  }).catch(() => null);
  // PositionManager indexes by a truncated ID. Check the full ID before using its key.
  if (key && keccak256(encodeAbiParameters(poolKeyParameters, key)) === id) {
    const [currency0, currency1, fee, tickSpacing, hooks] = key;
    return { currency0, currency1, fee, tickSpacing, hooks };
  }

  const query = (fromBlock: bigint, toBlock: bigint) =>
    client.getLogs({
      address: poolManager, event: initializeEvent, args: { id }, fromBlock, toBlock, strict: true,
    });

  let logs;
  try {
    logs = await query(0n, swapBlock);
  } catch {
    // Find the Initialize block by the first nonzero price when the provider limits log ranges.
    let low = 0n;
    let high = swapBlock;
    while (low < high) {
      const blockNumber = (low + high) / 2n;
      const [sqrtPriceX96] = await client.readContract({
        address: stateView, abi: slot0Abi, functionName: "getSlot0", args: [id], blockNumber,
      }).catch((error: unknown) => {
        // StateView itself may not have been deployed yet.
        if (error instanceof Error && "walk" in error && typeof error.walk === "function" &&
          error.walk((cause: Error) => cause.name === "ContractFunctionZeroDataError")) return [0n] as const;
        throw error;
      });

      if (sqrtPriceX96 === 0n) low = blockNumber + 1n;
      else high = blockNumber;
    }
    logs = await query(low, low);
  }

  if (!logs[0]) throw new Error("Pool Initialize event is unavailable");
  const { currency0, currency1, fee, tickSpacing, hooks } = logs[0].args;
  return { currency0, currency1, fee, tickSpacing, hooks };
}
