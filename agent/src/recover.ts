import { hexToBytes, keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem'
import type { PoolKey, Rpc } from './base.js'

type Receipt = { to: Address | null; logs: { address: Address; topics: Hex[] }[] }

const dynamicFee = 0x800000
const spacings = [1, 2, 4, 5, 8, 10, 15, 20, 25, 30, 40, 50, 60, 64, 80, 100, 120, 128, 200, 250, 300, 500, 1000, 2000]
const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

// A Swap log names the pool only by id. For a pool whose Initialize log is out of reach, the swap's own
// transaction usually touches both tokens and the hook, so the key is found by hashing candidate keys
// built from the addresses in that receipt until one matches the id.
export async function recoverKey(rpc: Rpc, poolId: Hex, txHash: Hex, swapFee: number): Promise<PoolKey | null> {
  const receipt = await rpc<Receipt | null>('eth_getTransactionReceipt', [txHash])
  if (!receipt) return null
  const tokens = new Set<string>([zeroAddress])
  const hooks = new Set<string>([zeroAddress])
  if (receipt.to) hooks.add(receipt.to.toLowerCase())
  for (const log of receipt.logs) {
    hooks.add(log.address.toLowerCase())
    if (log.topics[0] === transfer) tokens.add(log.address.toLowerCase())
    for (const topic of log.topics.slice(1)) {
      if (topic.startsWith('0x000000000000000000000000')) hooks.add(`0x${topic.slice(26)}`)
    }
  }
  const sorted = [...tokens].sort()
  const fees = [...new Set([swapFee, dynamicFee, 0, 100, 500, 3000, 10000])]
  const target = poolId.toLowerCase()
  const buffer = new Uint8Array(160)
  const view = new DataView(buffer.buffer)
  for (let a = 0; a < sorted.length; a++) {
    buffer.set(hexToBytes(sorted[a] as Hex), 12)
    for (let b = a + 1; b < sorted.length; b++) {
      buffer.set(hexToBytes(sorted[b] as Hex), 44)
      for (const hook of hooks) {
        buffer.set(hexToBytes(hook as Hex), 140)
        for (const fee of fees) {
          view.setUint32(92, fee)
          for (const tickSpacing of spacings) {
            view.setUint32(124, tickSpacing)
            if (toHex(keccak256(buffer, 'bytes')) === target) {
              return { currency0: sorted[a] as Address, currency1: sorted[b] as Address, fee, tickSpacing, hooks: hook as Address }
            }
          }
        }
      }
    }
  }
  return null
}
