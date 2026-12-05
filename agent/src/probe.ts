import { readFile } from 'node:fs/promises'
import { decodeErrorResult, encodeFunctionData, parseAbi, toHex, type Address, type Hex } from 'viem'
import { RpcError, type PoolKey, type Rpc } from './base.js'

export const probeAbi = parseAbi([
  'function probe((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, (bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) params, bytes hookData)',
  'error Measured(int128 amount0, int128 amount1)',
])

const wrappers = parseAbi([
  'error WrappedError(address target, bytes4 selector, bytes reason, bytes details)',
  'error UnexpectedRevertBytes(bytes revertData)',
  'error NotEnoughLiquidity(bytes32 poolId)',
])

const minSqrtPrice = 4295128739n
const maxSqrtPrice = 1461446703485210103287273052203988822378723970342n

export type Measurement =
  | { ok: true; amount0: string; amount1: string; out: string; filled: boolean }
  | { ok: false; revert: string; reason: string }

export async function probeCode(): Promise<Hex> {
  const artifact = new URL('../probe-helper/out/SwapProbe.sol/SwapProbe.json', import.meta.url)
  return (JSON.parse(await readFile(artifact, 'utf8')) as { deployedBytecode: { object: Hex } }).deployedBytecode.object
}

export function probeCalldata(key: PoolKey, zeroForOne: boolean, amountIn: bigint): Hex {
  return encodeFunctionData({
    abi: probeAbi,
    functionName: 'probe',
    args: [key, { zeroForOne, amountSpecified: -amountIn, sqrtPriceLimitX96: zeroForOne ? minSqrtPrice + 1n : maxSqrtPrice - 1n }, '0x'],
  })
}

export const revertText = (error: RpcError) => error.data && error.data !== '0x' ? error.data.slice(0, 1034) : error.message.slice(0, 120)

// Names from the public 4byte directory; unknown selectors are shown raw.
const names: Record<string, string> = {
  '0x575e24b4': 'beforeSwap', '0xb47b2fb1': 'afterSwap',
  '0x77efb076': 'Untrusted()', '0x82b42900': 'Unauthorized()',
}
const named = (selector: string) => names[selector] ?? selector

// Unwraps the PoolManager and V4Quoter error envelopes down to the selector the hook itself reverted with.
export function revertReason(data: string): string {
  if (!data.startsWith('0x')) return data
  try {
    const error = decodeErrorResult({ abi: wrappers, data: data as Hex })
    if (error.errorName === 'UnexpectedRevertBytes') return revertReason(error.args[0])
    if (error.errorName === 'NotEnoughLiquidity') return 'V4Quoter NotEnoughLiquidity: the swap would fill only part of the input'
    return `hook reverted in ${named(error.args[1])} with ${error.args[2] === '0x' ? 'no data' : named(error.args[2].slice(0, 10))}`
  } catch {
    return `selector ${data.slice(0, 10)}`
  }
}

// Runs the swap with the helper's code placed at `sender`, so the hook sees `sender` as the PoolManager caller.
export async function measure(
  rpc: Rpc, code: Hex, sender: Address, from: Address, key: PoolKey, zeroForOne: boolean, amountIn: bigint, block: number,
): Promise<Measurement> {
  try {
    await rpc<Hex>('eth_call', [
      { from, to: sender, data: probeCalldata(key, zeroForOne, amountIn) },
      toHex(block),
      { [sender]: { code } },
    ])
  } catch (error) {
    if (!(error instanceof RpcError)) throw error
    if (error.data?.startsWith('0x82933572')) {
      const [amount0, amount1] = decodeErrorResult({ abi: probeAbi, data: error.data }).args
      return {
        ok: true, amount0: amount0.toString(), amount1: amount1.toString(),
        out: (zeroForOne ? amount1 : amount0).toString(), filled: (zeroForOne ? amount0 : amount1) === -amountIn,
      }
    }
    if (!/revert/i.test(error.message)) throw error
    const revert = revertText(error)
    return { ok: false, revert, reason: revertReason(revert) }
  }
  throw new Error('SwapProbe returned without reverting')
}
