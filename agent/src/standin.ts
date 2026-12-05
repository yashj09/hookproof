import { readFile } from 'node:fs/promises'
import { encodeAbiParameters, encodeFunctionData, erc20Abi, keccak256, toHex, type Address, type Hex } from 'viem'
import { baseRpc, type Rpc } from './base.js'

// Base-native tokens carry the one-byte code 0xef and are executed by the Base node itself. Anvil has no such
// execution, so any call to one fails on a fork with "OpcodeNotFound".
export const isNativeToken = async (rpc: Rpc, token: Address) => await rpc<Hex>('eth_getCode', [token, 'latest']) === '0xef'

const balanceSlot = (holder: Address) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [holder, 0n]))
const word = (value: bigint) => toHex(value, { size: 32 })

async function standInCode(): Promise<Hex> {
  const artifact = new URL('../probe-helper/out/StandInToken.sol/StandInToken.json', import.meta.url)
  return (JSON.parse(await readFile(artifact, 'utf8')) as { deployedBytecode: { object: Hex } }).deployedBytecode.object
}

export type StandIn = { token: Address; forkBlock: number; seeded: Record<Address, string> }

// Fork only. Replaces a native token with a plain ERC-20 whose decimals, supply and the listed holders' balances are
// the real ones, read from Base at the fork block. Balances of every other address start at zero.
export async function standIn(fork: Rpc, token: Address, symbol: string, holders: Address[]): Promise<StandIn> {
  const info = await fork<{ forkConfig?: { forkBlockNumber?: number } }>('anvil_nodeInfo', [])
  const forkBlock = info.forkConfig?.forkBlockNumber
  if (forkBlock === undefined) throw new Error('The anvil node is not a fork, so there is no real token state to copy')
  const real = await baseRpc()
  const read = async (data: Hex) => BigInt(await real<Hex>('eth_call', [{ to: token, data }, toHex(forkBlock)]))
  const [decimals, supply, ...balances] = await Promise.all([
    read(encodeFunctionData({ abi: erc20Abi, functionName: 'decimals' })),
    read(encodeFunctionData({ abi: erc20Abi, functionName: 'totalSupply' })),
    ...holders.map(holder => read(encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [holder] }))),
  ])
  const name = Buffer.from(symbol)
  if (name.length > 31) throw new Error(`Symbol ${symbol} is too long for a short storage string`)
  await fork('anvil_setCode', [token, await standInCode()])
  await fork('anvil_setStorageAt', [token, word(2n), word(supply)])
  await fork('anvil_setStorageAt', [token, word(3n), word(decimals)])
  // Solidity short string: the bytes left-aligned, twice the length in the last byte.
  await fork('anvil_setStorageAt', [token, word(4n), toHex(Buffer.concat([name, Buffer.alloc(31 - name.length), Buffer.from([name.length * 2])]))])
  const seeded: Record<Address, string> = {}
  for (const [index, holder] of holders.entries()) {
    await fork('anvil_setStorageAt', [token, balanceSlot(holder), word(balances[index])])
    seeded[holder] = balances[index].toString()
  }
  return { token, forkBlock, seeded }
}

// Fork only. Adds to a holder's balance of a stand-in token by writing its storage.
export async function mintStandIn(fork: Rpc, token: Address, holder: Address, amount: bigint) {
  const held = BigInt(await fork<Hex>('eth_getStorageAt', [token, balanceSlot(holder), 'latest']))
  await fork('anvil_setStorageAt', [token, balanceSlot(holder), word(held + amount)])
}
