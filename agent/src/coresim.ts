import { decodeFunctionResult, encodeFunctionData, parseAbi, toHex, zeroAddress, type Hex } from 'viem'
import { RpcError, usdc, type PoolKey, type Rpc } from './base.js'
import { artifact } from './contracts.js'

export const lensAddress = '0x00000000000000000000000000000000c0de51a1'

export const lensAbi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct SimResult { int256 amount0; int256 amount1; uint160 sqrtPriceX96After; int24 tickAfter; uint32 ticksCrossed; uint24 lpFee; uint24 protocolFee; }',
  'function simulate(PoolKey key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) view returns (SimResult)',
])

const minSqrtPrice = 4295128739n
const maxSqrtPrice = 1461446703485210103287273052203988822378723970342n

export type CoreResult =
  | { ok: true; out: string; filled: boolean; lpFee: number; protocolFee: number; ticksCrossed: number }
  | { ok: false; reason: string }

export const lensCode = async (): Promise<Hex> => (await artifact('CoreSimLens')).deployedBytecode.object

export function simulateCall(code: Hex, key: PoolKey, zeroForOne: boolean, amountIn: bigint) {
  const data = encodeFunctionData({
    abi: lensAbi,
    functionName: 'simulate',
    args: [key, zeroForOne, -amountIn, zeroForOne ? minSqrtPrice + 1n : maxSqrtPrice - 1n],
  })
  return { call: { to: lensAddress, data }, override: { [lensAddress]: { code } } }
}

export function decodeCore(response: Hex, zeroForOne: boolean, amountIn: bigint): CoreResult {
  const result = decodeFunctionResult({ abi: lensAbi, functionName: 'simulate', data: response })
  const [paid, out] = zeroForOne ? [result.amount0, result.amount1] : [result.amount1, result.amount0]
  return {
    ok: true, out: out.toString(), filled: paid === -amountIn,
    lpFee: result.lpFee, protocolFee: result.protocolFee, ticksCrossed: result.ticksCrossed,
  }
}

// The hookless counterfactual: v4-core's swap loop over the pool's state at `block`, with no hook call at all.
export async function coreSim(
  rpc: Rpc, code: Hex, key: PoolKey, zeroForOne: boolean, amountIn: bigint, block: number | 'latest',
): Promise<CoreResult> {
  const { call, override } = simulateCall(code, key, zeroForOne, amountIn)
  try {
    const response = await rpc<Hex>('eth_call', [call, block === 'latest' ? block : toHex(block), override])
    return decodeCore(response, zeroForOne, amountIn)
  } catch (error) {
    if (!(error instanceof RpcError) || !/revert/i.test(error.message)) throw error
    return { ok: false, reason: error.data && error.data !== '0x' ? `selector ${error.data.slice(0, 10)}` : error.message.slice(0, 120) }
  }
}

// (core - path) / core in basis points, to 0.01 bp. Positive: the path returned less than the hookless re-run.
export function gapBps(coreOut: bigint, pathOut: bigint): number | null {
  if (coreOut <= 0n) return null
  return Number((coreOut - pathOut) * 1_000_000n / coreOut) / 100
}

const ethUsdcKey: PoolKey = { currency0: zeroAddress, currency1: usdc, fee: 500, tickSpacing: 10, hooks: zeroAddress }

// Spot ETH price from the hookless ETH/USDC 0.05% pool: what 0.01 ETH buys there, fee included.
export async function ethUsd(rpc: Rpc, code: Hex, block: number | 'latest'): Promise<number> {
  const result = await coreSim(rpc, code, ethUsdcKey, true, 10n ** 16n, block)
  if (!result.ok) throw new Error(`ETH/USDC reference pool did not simulate: ${result.reason}`)
  return Number(result.out) / 1e4
}
