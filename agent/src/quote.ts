import { encodeFunctionData, parseAbi, type Hex } from 'viem'
import type { PoolKey } from './base.js'

export const quoteAbi = parseAbi([
  'function quoteExactInputSingle(((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)',
])

export function quoteCalldata(poolKey: PoolKey, zeroForOne: boolean, exactAmount: bigint): Hex {
  return encodeFunctionData({
    abi: quoteAbi,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey, zeroForOne, exactAmount, hookData: '0x' }],
  })
}
