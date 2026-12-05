import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip, gunzip } from 'node:zlib'
import {
  decodeEventLog, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, keccak256,
  parseAbi, parseAbiItem, toEventSelector, toHex, zeroAddress, type Address, type Hex,
} from 'viem'
import {
  baseRpc, manager, multicall3, positionManager, prunedHistory, router, routedFlow, RpcError, settlerDeployer, usdc, weth,
  type HookedPool, type PoolKey, type Rpc, type RpcLog, type ScanSummary,
} from './base.js'
import { cache, data, ensureCache, readJson, writeAtomic, writeJson } from './data.js'
import { quoteAbi, quoteCalldata } from './quote.js'
import { recoverKey } from './recover.js'

const initialize = parseAbiItem('event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)')
const swap = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)')
const deployed = parseAbiItem('event Deployed(uint128 indexed feature, uint32 indexed nonce, address indexed instance)')
const lookups = parseAbi([
  'function ownerOf(uint256 feature) view returns (address)',
  'function prev(uint128 feature) view returns (address)',
  'function poolKeys(bytes25 poolId) view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)',
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])',
])
const keyParams = [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }] as const

const permissions = [
  'beforeInitialize', 'afterInitialize', 'beforeAddLiquidity', 'afterAddLiquidity',
  'beforeRemoveLiquidity', 'afterRemoveLiquidity', 'beforeSwap', 'afterSwap',
  'beforeDonate', 'afterDonate', 'beforeSwapReturnDelta', 'afterSwapReturnDelta',
  'afterAddLiquidityReturnDelta', 'afterRemoveLiquidityReturnDelta',
]

const compress = promisify(gzip)
const decompress = promisify(gunzip)
const windowDays = Number(process.env.HOOKPROOF_WINDOW_DAYS ?? 30)
const maxListed = 3000
const recoverLimit = 80
const topicAddress = (topic: Hex) => `0x${topic.slice(-40).toLowerCase()}` as Address
const lower = (address: Address) => address.toLowerCase() as Address
const poolIdOf = (key: PoolKey) =>
  keccak256(encodeAbiParameters(keyParams, [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]))

async function scanLogs(
  rpc: Rpc,
  label: string,
  address: Address,
  topics: (Hex | Hex[] | null)[],
  start: number,
  end: number,
  pageSize: number,
  workers: number,
  consume: (logs: RpcLog[]) => void,
) {
  let read = 0
  let reused = 0
  let completed = 0
  let next = start
  const total = Math.ceil((end + 1) / pageSize) - Math.floor(start / pageSize)

  async function page(from: number, to: number) {
    const path = join(cache, `base-${label}-${from}-${to}.json.gz`)
    let bytes: Buffer | undefined
    try {
      bytes = await readFile(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (bytes) {
      reused++
      consume(JSON.parse((await decompress(bytes)).toString()) as RpcLog[])
      return
    }

    let logs: RpcLog[]
    try {
      logs = await rpc<RpcLog[]>('eth_getLogs', [{ address, topics, fromBlock: toHex(from), toBlock: toHex(to) }])
    } catch (error) {
      const limit = error instanceof RpcError &&
        (error.code === 413 || /block range|range limit|too (?:large|many)|query returned more|response size|limit exceeded|max results|10 block/i.test(error.message))
      if (!limit || from === to) throw new Error(`${label} blocks ${from}–${to}: ${(error as Error).message}`)
      const mid = Math.floor((to + from) / 2)
      await page(from, mid)
      await page(mid + 1, to)
      return
    }
    logs = logs.map(({ blockNumber, transactionHash, logIndex, topics, data }) => ({ blockNumber, transactionHash, logIndex, topics, data }))
    await writeAtomic(path, await compress(JSON.stringify(logs)))
    read++
    consume(logs)
  }

  async function worker() {
    while (next <= end) {
      const from = next
      const to = Math.min(end, (Math.floor(from / pageSize) + 1) * pageSize - 1)
      next = to + 1
      await page(from, to)
      if (++completed % 20 === 0) console.log(`${label}: ${completed}/${total} ranges`)
    }
  }
  await Promise.all(Array.from({ length: workers }, worker))
  console.log(`${label}: ${read} RPC pages, ${reused} cached pages`)
}

type Block = { number: Hex; timestamp: Hex }

// Base's block time has changed (2 s, now about 0.2 s), so the window start is searched by timestamp, never estimated.
async function firstBlockAt(rpc: Rpc, cutoff: number, end: number) {
  let low = 0
  let high = end
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const block = await rpc<Block | null>('eth_getBlockByNumber', [toHex(mid), false]).catch((error: unknown) => {
      if (prunedHistory(error)) return null
      throw error
    })
    // A pruned block is older than anything the node can serve.
    if (!block || Number(block.timestamp) < cutoff) low = mid + 1
    else high = mid
  }
  return rpc<Block>('eth_getBlockByNumber', [toHex(low), false])
}

// Public nodes refuse logs older than their pruning horizon; find the first block they still serve.
async function firstServedLogBlock(rpc: Rpc, floor: number, end: number) {
  const served = async (block: number) => {
    try {
      await rpc('eth_getLogs', [{ address: settlerDeployer, fromBlock: toHex(block), toBlock: toHex(block) }])
      return true
    } catch (error) {
      if (prunedHistory(error)) return false
      throw error
    }
  }
  if (await served(floor)) return floor
  let low = floor
  let high = end
  while (high - low > 50_000) {
    const mid = Math.floor((low + high) / 2)
    if (await served(mid)) high = mid
    else low = mid
  }
  // The horizon advances while the scan runs, so leave a margin.
  return high + 200_000
}

async function multicall<T>(rpc: Rpc, calls: { target: Address; callData: Hex }[], decode: (data: Hex) => T, size = 400) {
  const out = new Array<T | null>(calls.length).fill(null)
  let next = 0
  async function worker() {
    while (next < calls.length) {
      const start = next
      next += size
      const batch = calls.slice(start, start + size).map(call => ({ ...call, allowFailure: true }))
      const response = await rpc<Hex>('eth_call', [{
        to: multicall3, data: encodeFunctionData({ abi: lookups, functionName: 'aggregate3', args: [batch] }),
      }, 'latest'])
      decodeFunctionResult({ abi: lookups, functionName: 'aggregate3', data: response }).forEach(({ success, returnData }, index) => {
        if (success && returnData !== '0x') out[start + index] = decode(returnData)
      })
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return out
}

// Settler evidence, strongest first: the 0x Deployer's own lookups, its Deployed logs, then bytecode.
async function settlerSet(rpc: Rpc, fromBlock: number, toBlock: number, candidates: Address[]) {
  const found = new Map<Address, string>()
  const features = [2n, 3n, 4n, 5n]
  const registered = await multicall(rpc, features.flatMap(feature => [
    { target: settlerDeployer as Address, callData: encodeFunctionData({ abi: lookups, functionName: 'ownerOf', args: [feature] }) },
    { target: settlerDeployer as Address, callData: encodeFunctionData({ abi: lookups, functionName: 'prev', args: [feature] }) },
  ]), result => lower(`0x${result.slice(-40)}`))
  registered.forEach((address, index) => {
    if (address && address !== zeroAddress) found.set(address, `0x Deployer ${index % 2 ? 'prev' : 'ownerOf'}(${features[index >> 1]})`)
  })
  await scanLogs(rpc, 'deployer', settlerDeployer, [toEventSelector(deployed)], fromBlock, toBlock, 50_000, 4, logs => {
    for (const log of logs) {
      const address = topicAddress(log.topics[3])
      if (!found.has(address)) found.set(address, `0x Deployer Deployed log, feature ${Number(log.topics[1])} nonce ${Number(log.topics[2])}`)
    }
  })
  // Settlers rotated out before the node's log horizon: recognised by the selector of Settler.execute or executeMetaTxn.
  await Promise.all(candidates.filter(address => !found.has(address) && address !== router).map(async address => {
    const code = await rpc<Hex>('eth_getCode', [address, 'latest'])
    if (code.includes('631fff991f')) found.set(address, 'bytecode dispatches Settler.execute (0x1fff991f)')
    else if (code.includes('63fd3ad6d4')) found.set(address, 'bytecode dispatches Settler.executeMetaTxn (0xfd3ad6d4)')
  }))
  return found
}

type Agg = { senders: Map<Address, number>; abs0: bigint; abs1: bigint; swaps: number; sampleTx: Hex; sampleFee: number }

async function main() {
  await ensureCache()
  const rpc = await baseRpc()
  const requested = process.env.HOOKPROOF_SCAN_END_BLOCK
  const pageSize = Number(process.env.HOOKPROOF_LOG_BLOCKS ?? 5000)
  const last = await rpc<Block>('eth_getBlockByNumber', [requested ? toHex(Number(requested)) : 'finalized', false])
  const toBlock = Number(last.number)
  const first = await firstBlockAt(rpc, Number(last.timestamp) - windowDays * 86_400, toBlock)
  const fromBlock = Number(first.number)
  const days = (Number(last.timestamp) - Number(first.timestamp)) / 86_400
  console.log(`Base mainnet scan via ${rpc.host}: blocks ${fromBlock}–${toBlock}, ${days.toFixed(2)} days (${windowDays} requested)`)

  const aggs = new Map<Hex, Agg>()
  let swapLogs = 0
  await scanLogs(rpc, 'swap', manager, [toEventSelector(swap)], fromBlock, toBlock, pageSize, 6, logs => {
    swapLogs += logs.length
    for (const log of logs) {
      let agg = aggs.get(log.topics[1])
      if (!agg) {
        aggs.set(log.topics[1], agg = {
          senders: new Map(), abs0: 0n, abs1: 0n, swaps: 0,
          sampleTx: log.transactionHash, sampleFee: Number(`0x${log.data.slice(-6)}`),
        })
      }
      const sender = topicAddress(log.topics[2])
      agg.senders.set(sender, (agg.senders.get(sender) ?? 0) + 1)
      agg.swaps++
      const amount0 = BigInt.asIntN(128, BigInt(`0x${log.data.slice(2, 66)}`))
      const amount1 = BigInt.asIntN(128, BigInt(`0x${log.data.slice(66, 130)}`))
      agg.abs0 += amount0 < 0n ? -amount0 : amount0
      agg.abs1 += amount1 < 0n ? -amount1 : amount1
    }
  })
  if (!swapLogs) throw new Error('No PoolManager Swap logs found')
  console.log(`${swapLogs} swap logs across ${aggs.size} pools`)

  const keys = new Map<Hex, PoolKey>()
  const lookback = Number(process.env.HOOKPROOF_INIT_LOOKBACK_BLOCKS ?? 20_000_000)
  const initializeFromBlock = await firstServedLogBlock(rpc, Math.max(0, toBlock - lookback), fromBlock)
  await scanLogs(rpc, 'initialize', manager, [toEventSelector(initialize)], initializeFromBlock, toBlock, 50_000, 4, logs => {
    for (const log of logs) {
      if (!aggs.has(log.topics[1])) continue
      const { id, currency0, currency1, fee, tickSpacing, hooks } = decodeEventLog({ abi: [initialize], topics: log.topics, data: log.data }).args
      keys.set(id, { currency0: lower(currency0), currency1: lower(currency1), fee, tickSpacing, hooks: lower(hooks) })
    }
  })
  const keysFromInitializeLogs = keys.size

  // Pools initialized before the node's log horizon: PositionManager stores the key of every pool it minted into.
  const unknown = [...aggs.keys()].filter(id => !keys.has(id))
  const stored = await multicall(rpc, unknown.map(id => ({
    target: positionManager as Address,
    callData: encodeFunctionData({ abi: lookups, functionName: 'poolKeys', args: [id.slice(0, 52) as Hex] }),
  })), result => decodeFunctionResult({ abi: lookups, functionName: 'poolKeys', data: result }))
  unknown.forEach((id, index) => {
    const found = stored[index]
    if (!found) return
    const key = { currency0: lower(found[0]), currency1: lower(found[1]), fee: found[2], tickSpacing: found[3], hooks: lower(found[4]) }
    if (poolIdOf(key) === id) keys.set(id, key)
  })
  const keysFromPositionManager = keys.size - keysFromInitializeLogs

  const senderTotals = new Map<Address, number>()
  for (const agg of aggs.values()) {
    for (const [sender, count] of agg.senders) senderTotals.set(sender, (senderTotals.get(sender) ?? 0) + count)
  }
  const busiest = [...senderTotals].sort((a, b) => b[1] - a[1]).slice(0, 150).map(([sender]) => sender)

  const settlerEvidence = await settlerSet(rpc, initializeFromBlock, toBlock, busiest)
  const isSettler = (sender: Address) => settlerEvidence.has(sender)
  const routedCount = (agg: Agg) => [...agg.senders].reduce((sum, [sender, count]) => sum + (sender === router || isSettler(sender) ? count : 0), 0)

  // The busiest routed pools that still have no key get a receipt-based recovery, so the top of the ranking is complete.
  const recoveredPath = join(cache, 'recovered-keys.json')
  let recovered: Record<Hex, PoolKey | null> = {}
  try {
    recovered = await readJson(recoveredPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const pending = [...aggs].filter(([id]) => !keys.has(id))
    .map(([id, agg]) => ({ id, agg, routed: routedCount(agg) }))
    .sort((a, b) => b.routed - a.routed).slice(0, recoverLimit)
  let keysFromReceipts = 0
  for (const { id, agg } of pending) {
    if (!(id in recovered)) recovered[id] = await recoverKey(rpc, id, agg.sampleTx, agg.sampleFee)
    const key = recovered[id]
    if (key && poolIdOf(key) === id) {
      keys.set(id, key)
      keysFromReceipts++
    }
  }
  await writeJson(recoveredPath, recovered)
  console.log(`receipt recovery: ${keysFromReceipts}/${pending.length} keys`)

  const [ethOut] = decodeFunctionResult({
    abi: quoteAbi, functionName: 'quoteExactInputSingle',
    data: await rpc<Hex>('eth_call', [{
      to: '0x0d5e0f971ed27fbff6c2837bf31316121532048d',
      data: quoteCalldata({ currency0: zeroAddress, currency1: usdc, fee: 500, tickSpacing: 10, hooks: zeroAddress }, true, 10n ** 16n),
    }, 'latest']),
  })
  const ethUsd = Number(ethOut) / 1e4

  const rows: HookedPool[] = []
  const hookedSenders = new Map<Address, number>()
  const settlerHooked = new Map<Address, number>()
  const settlerAll = new Map<Address, number>()
  const unresolved: { poolId: Hex; swaps: number; routed: number }[] = []
  let hooklessPools = 0
  let hooklessSwaps = 0
  for (const [poolId, agg] of aggs) {
    let routerSwaps = 0
    let settlerSwaps = 0
    for (const [sender, count] of agg.senders) {
      if (sender === router) routerSwaps += count
      else if (isSettler(sender)) {
        settlerSwaps += count
        settlerAll.set(sender, (settlerAll.get(sender) ?? 0) + count)
      }
    }
    const key = keys.get(poolId)
    if (!key) {
      unresolved.push({ poolId, swaps: agg.swaps, routed: routerSwaps + settlerSwaps })
      continue
    }
    if (key.hooks === zeroAddress) {
      hooklessPools++
      hooklessSwaps += agg.swaps
      continue
    }
    for (const [sender, count] of agg.senders) {
      hookedSenders.set(sender, (hookedSenders.get(sender) ?? 0) + count)
      if (isSettler(sender)) settlerHooked.set(sender, (settlerHooked.get(sender) ?? 0) + count)
    }
    const usd = (currency: Address, amount: bigint) =>
      currency === usdc ? Number(amount) / 1e6
        : currency === zeroAddress || currency === weth ? Number(amount) / 1e18 * ethUsd
          : null
    rows.push({
      poolId,
      key,
      hookPermissions: permissions.filter((_, index) => (BigInt(key.hooks) & (1n << BigInt(13 - index))) !== 0n),
      routerSwaps30d: routerSwaps,
      settlerSwaps30d: settlerSwaps,
      otherSenders30d: agg.swaps - routerSwaps - settlerSwaps,
      volumeUsd30d: usd(key.currency0, agg.abs0) ?? usd(key.currency1, agg.abs1),
    })
  }
  rows.sort((a, b) => routedFlow(b) - routedFlow(a) || b.otherSenders30d - a.otherSenders30d || a.poolId.localeCompare(b.poolId))
  unresolved.sort((a, b) => b.routed - a.routed || b.swaps - a.swaps)

  const label = (sender: Address) =>
    sender === router ? 'UniversalRouter'
      : isSettler(sender) ? '0x Settler'
        : 'other'
  const settlers = [...settlerEvidence].map(([address, source]) => ({
    address,
    source,
    hookedSwaps: settlerHooked.get(address) ?? 0,
    allSwaps: settlerAll.get(address) ?? 0,
  })).sort((a, b) => b.hookedSwaps - a.hookedSwaps || b.allSwaps - a.allSwaps)

  const listed = rows.slice(0, maxListed)
  const summary: ScanSummary = {
    rpcHost: rpc.host,
    windowDays: Math.round(days * 100) / 100,
    fromBlock,
    toBlock,
    fromTime: new Date(Number(first.timestamp) * 1000).toISOString(),
    toTime: new Date(Number(last.timestamp) * 1000).toISOString(),
    initializeFromBlock,
    swapLogs,
    poolsWithSwaps: aggs.size,
    keysFromInitializeLogs,
    keysFromPositionManager,
    keysFromReceipts,
    unresolvedPools: unresolved.length,
    unresolvedSwaps: unresolved.reduce((sum, pool) => sum + pool.swaps, 0),
    unresolvedRoutedSwaps: unresolved.reduce((sum, pool) => sum + pool.routed, 0),
    hooklessPools,
    hooklessSwaps,
    hookedPools: rows.length,
    hookedPoolsListed: listed.length,
    hooks: new Set(rows.map(pool => pool.key.hooks)).size,
    routedPools: rows.filter(pool => routedFlow(pool) > 0).length,
    routerSwaps: rows.reduce((sum, pool) => sum + pool.routerSwaps30d, 0),
    settlerSwaps: rows.reduce((sum, pool) => sum + pool.settlerSwaps30d, 0),
    otherSwaps: rows.reduce((sum, pool) => sum + pool.otherSenders30d, 0),
    ethUsd,
    settlers,
    topHookedSenders: [...hookedSenders].sort((a, b) => b[1] - a[1]).slice(0, 25)
      .map(([address, swaps]) => ({ address, swaps, label: label(address) })),
  }

  await writeAtomic(join(data, 'hooked-pools.json'), '[\n' + listed.map(pool => JSON.stringify(pool)).join(',\n') + '\n]\n')
  await writeJson(join(data, 'scan-summary.json'), summary)
  await writeJson(join(cache, 'unresolved-pools.json'), unresolved)
  console.log(`Pool keys: ${keysFromInitializeLogs} from Initialize logs since block ${initializeFromBlock}, ${keysFromPositionManager} from PositionManager.poolKeys, ${keysFromReceipts} from swap receipts, ${unresolved.length} unresolved (${summary.unresolvedSwaps} swaps, ${summary.unresolvedRoutedSwaps} routed)`)
  console.log(`${hooklessPools} hookless pools (${hooklessSwaps} swaps); ${rows.length} hooked pools across ${summary.hooks} hooks, ${summary.routedPools} with routed flow`)
  console.log(`Hooked-pool swaps: ${summary.routerSwaps} UniversalRouter, ${summary.settlerSwaps} 0x Settler across ${settlers.filter(s => s.hookedSwaps).length} Settler addresses, ${summary.otherSwaps} other`)
}

await main().catch((error: Error) => {
  console.error(error.message)
  // Exit at once: other log workers would otherwise keep fetching after a failure.
  process.exit(1)
})
