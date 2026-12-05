import { erc20Abi, getAddress, isAddress, parseAbi, parseUnits, zeroAddress, type Address } from "viem";
import type { PoolKey } from "./pool-manager.ts";

export const checkedSwapAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function swap(PoolKey key, bool zeroForOne, uint128 amountIn, uint16 maxTakeBps, uint128 minOut) payable returns (uint128 delivered)",
  "function verifier() view returns (address)",
  "error InvalidAmountIn()",
  "error InvalidTakeLimit()",
  "error SenderDiscrimination(address hook)",
  "error InsufficientOutput(uint128 delivered, uint128 required)",
  "error PoolNotInitialized()",
]);

export const maxTakeBps = 10_000;
export const maxAmountIn = (1n << 127n) - 1n;
export const maxMinOut = (1n << 128n) - 1n;
export const poolFields = ["currency0", "currency1", "fee", "tickSpacing", "hooks"] as const;
export type PoolFields = Record<(typeof poolFields)[number], string>;

export function parsePoolKey(fields: PoolFields): PoolKey | null {
  const { currency0, currency1, fee, tickSpacing, hooks } = fields;
  if (![currency0, currency1, hooks].every((value) => isAddress(value))) return null;
  if (BigInt(currency0) >= BigInt(currency1) || !/^\d+$/.test(fee) || !/^\d+$/.test(tickSpacing)) return null;
  const lpFee = Number(fee);
  const spacing = Number(tickSpacing);
  if ((lpFee > 1_000_000 && lpFee !== 0x800000) || spacing < 1 || spacing > 32_767) return null;
  return { currency0: getAddress(currency0), currency1: getAddress(currency1), fee: lpFee, tickSpacing: spacing, hooks: getAddress(hooks) };
}

export function parseTokenAmount(value: string, decimals: number, max: bigint): bigint | null {
  const normalized = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const [, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) return null;
  const amount = parseUnits(normalized, decimals);
  return amount <= max ? amount : null;
}

export function minimumDelivery(coreOut: bigint, limit: number, minOut: bigint) {
  const takeLimit = coreOut * BigInt(maxTakeBps - limit) / BigInt(maxTakeBps);
  return minOut > takeLimit ? minOut : takeLimit;
}

export const inputCurrency = (key: PoolKey, zeroForOne: boolean) => zeroForOne ? key.currency0 : key.currency1;
export const outputCurrency = (key: PoolKey, zeroForOne: boolean) => zeroForOne ? key.currency1 : key.currency0;

export function swapApproval(
  { key, zeroForOne, amountIn }: Pick<CheckedSwap, "key" | "zeroForOne" | "amountIn">,
  spender: Address,
  owner: Address,
) {
  const address = inputCurrency(key, zeroForOne);
  if (address === zeroAddress) return null;
  return {
    allowance: { address, abi: erc20Abi, functionName: "allowance", args: [owner, spender] },
    approve: { address, abi: erc20Abi, functionName: "approve", args: [spender, amountIn] },
  } as const;
}

type CheckedSwap = {
  key: PoolKey;
  zeroForOne: boolean;
  amountIn: bigint;
  limit: number;
  minOut: bigint;
};

export function checkedSwapRequest(address: Address, swap: CheckedSwap) {
  const { key, zeroForOne, amountIn, limit, minOut } = swap;
  if (!Number.isInteger(limit) || limit < 0 || limit > maxTakeBps) throw new Error("Invalid take limit");
  if (amountIn <= 0n || amountIn > maxAmountIn || minOut < 0n || minOut > maxMinOut) {
    throw new Error("Invalid swap amount");
  }
  return {
    address,
    abi: checkedSwapAbi,
    functionName: "swap",
    args: [key, zeroForOne, amountIn, limit, minOut],
    value: inputCurrency(key, zeroForOne) === zeroAddress ? amountIn : 0n,
  } as const;
}
