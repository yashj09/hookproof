import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Address, Hex } from 'viem'
import { router, type HookedPool, type PoolKey, type ScanSummary } from './base.js'
import type { ProbeRecord } from './agent.js'
import { data, readJson, writeAtomic } from './data.js'
import type { DirectionResult, PoolPrescreen, PrescreenFile } from './prescreen.js'

// 'same for all': every sender path completed with one output. 'refused': no sender path completed in either direction.
export type FeedOutcome = 'same for all' | 'router only' | 'some senders refused' | 'amounts differ by sender' | 'refused'

export type FeedDirection = {
  zeroForOne: boolean
  amountIn: string
  coreOut: string | null
  quoterOut: string | null
  routerOut: string | null
  freshOut: string | null
  // Output per sender path the pre-screen tried (UniversalRouter and a fresh address from two origins each, and the 0x Settlers); null where the hook refused it.
  paths: Record<string, string | null>
  // Gap of the completing sender paths to the hookless re-run, in bps; null when none completed or the re-run returned zero.
  gapBps: number | null
  // Which callers the hook refused on this state, and with what.
  refused: string[]
  refusalReason: string | null
}

export type FeedProbe = {
  mode: 'dry-run' | 'live'
  time: string
  outcome: 'verdict' | 'refused'
  zeroForOne: boolean
  amountIn: string
  usd: number | null
  txHash: Hex | null
  blockNumber: number | null
  probeId: number | null
  actualOut: string | null
  coreOut: string | null
  // Output tokens that reached the prober; below actualOut when the token charges on transfer.
  deliveredOut: string | null
  takeBps: number | null
  flags: string[]
  refusedPaths: string[]
  // ProbeVerifier.pathFailures as stored: bit 1 V4Quoter, 2 UniversalRouter, 4 fresh proxy.
  pathFailures: number | null
  // Who made the real swap: UniversalRouter only when the hook refused the fresh proxy.
  realPath: 'fresh proxy' | 'UniversalRouter' | null
  // Dry runs only: Base-native tokens replaced by a plain ERC-20 on the local fork.
  forkStandIns: Address[]
  hypothesis: { from: 'llm' | 'baseline'; expectedTakeBps: number; treatsSendersDifferently: boolean; result: string | null }
  note: string
}

export type FeedPool = {
  rank: number
  poolId: Hex
  key: PoolKey
  symbols: [string | null, string | null]
  hookPermissions: string[]
  routerSwaps30d: number
  settlerSwaps30d: number
  otherSenders30d: number
  volumeUsd30d: number | null
  prescreen: null | {
    block: number
    outcome: FeedOutcome
    senderDependent: boolean
    // Largest gap in either direction.
    gapBps: number | null
    directions: FeedDirection[]
  }
  latestProbe: FeedProbe | null
}

export type WebFeed = {
  generatedAt: string
  window: { days: number; fromBlock: number; toBlock: number; fromTime: string; toTime: string }
  prescreenBlock: number | null
  ethUsd: number | null
  pools: FeedPool[]
}

const maxPools = 200
const maxBytes = 500_000

function direction(result: DirectionResult): FeedDirection {
  const out = (name: string) => {
    const found = result.paths.find(path => path.path === name)?.result
    return found?.ok ? found.out : null
  }
  const label = (name: string) => name.replace(', second origin', '').replace(/ \d+$/, '')
  const refusedPaths = result.paths.filter(path => !path.result.ok)
  const reasons = [...new Set(refusedPaths.flatMap(path => path.result.ok ? [] : [path.result.reason]))]
  const gaps = result.paths.flatMap(path => path.gapBps === null ? [] : [path.gapBps])
  return {
    zeroForOne: result.zeroForOne,
    amountIn: result.amountIn,
    coreOut: result.core.ok ? result.core.out : null,
    quoterOut: result.quoter.ok ? result.quoter.out : null,
    routerOut: out('UniversalRouter'),
    freshOut: out('fresh address'),
    paths: Object.fromEntries(result.paths.map(path => [path.path, path.result.ok ? path.result.out : null])),
    gapBps: gaps.length ? gaps.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a) : null,
    refused: [...new Set([...(result.quoter.ok ? [] : ['V4Quoter']), ...refusedPaths.map(path => label(path.path))])],
    refusalReason: reasons.length ? reasons.join(' / ') : result.quoter.ok ? null : result.quoter.reason,
  }
}

function outcome(pool: PoolPrescreen): FeedOutcome {
  if (pool.amountsDiffer) return 'amounts differ by sender'
  const completed = pool.directions.flatMap(result => result.paths.filter(path => path.result.ok))
  if (!completed.length) return 'refused'
  if (!pool.directions.some(result => result.pathsDiffer)) return 'same for all'
  return completed.every(path => path.sender === router) ? 'router only' : 'some senders refused'
}

function probe(record: ProbeRecord): FeedProbe {
  const verdict = record.outcome === 'verdict' ? record : null
  return {
    mode: record.mode, time: record.time, outcome: record.outcome, zeroForOne: record.zeroForOne, amountIn: record.amountIn, usd: record.usd,
    txHash: verdict?.txHash ?? null, blockNumber: verdict?.verdict.blockNumber ?? null, probeId: verdict?.verdict.probeId ?? null,
    actualOut: verdict?.verdict.actualOut ?? null, coreOut: verdict?.verdict.coreOut ?? null, takeBps: verdict?.takeBpsExact ?? null,
    deliveredOut: verdict?.deliveredOut ?? null, flags: verdict?.flags ?? [], refusedPaths: verdict?.refusedPaths ?? [],
    pathFailures: verdict?.pathFailures ?? null, realPath: verdict?.realPath ?? null,
    forkStandIns: record.forkStandIns?.map(entry => entry.token) ?? [],
    hypothesis: {
      from: record.hypothesis.from, expectedTakeBps: record.hypothesis.prediction.expectedTakeBps,
      treatsSendersDifferently: record.hypothesis.prediction.treatsSendersDifferently, result: verdict?.comparison.result ?? null,
    },
    note: record.note,
  }
}

export async function writeFeed(): Promise<{ pools: number; bytes: number }> {
  const optional = <T>(path: string) => readJson<T>(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  const [pools, scan, screen, probes] = await Promise.all([
    readJson<HookedPool[]>(join(data, 'hooked-pools.json')),
    readJson<ScanSummary>(join(data, 'scan-summary.json')),
    optional<PrescreenFile>(join(data, 'prescreen.json')),
    readFile(join(data, 'probes.jsonl'), 'utf8').then(
      text => text.split('\n').filter(Boolean).map(line => JSON.parse(line) as ProbeRecord),
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return [] as ProbeRecord[]
      }),
  ])
  const screened = new Map(screen?.pools.map(pool => [pool.poolId, pool]))
  // A mainnet probe always outranks a fork rehearsal; within a mode the newest wins.
  const latest = new Map<Hex, ProbeRecord>()
  for (const record of probes) {
    const held = latest.get(record.poolId)
    if (!held || held.mode === record.mode || record.mode === 'live') latest.set(record.poolId, record)
  }
  const symbol = (token: Address) => screen?.symbols[token] ?? null
  const feed: WebFeed = {
    generatedAt: new Date().toISOString(),
    window: { days: scan.windowDays, fromBlock: scan.fromBlock, toBlock: scan.toBlock, fromTime: scan.fromTime, toTime: scan.toTime },
    prescreenBlock: screen?.block ?? null,
    ethUsd: screen?.ethUsd ?? null,
    pools: pools.slice(0, maxPools).map((pool, index) => {
      const result = screened.get(pool.poolId)
      const record = latest.get(pool.poolId)
      const directions = result?.directions.map(direction) ?? []
      const gaps = directions.flatMap(entry => entry.gapBps === null ? [] : [entry.gapBps])
      return {
        rank: index + 1, poolId: pool.poolId, key: pool.key, symbols: [symbol(pool.key.currency0), symbol(pool.key.currency1)],
        hookPermissions: pool.hookPermissions, routerSwaps30d: pool.routerSwaps30d, settlerSwaps30d: pool.settlerSwaps30d,
        otherSenders30d: pool.otherSenders30d, volumeUsd30d: pool.volumeUsd30d === null ? null : Math.round(pool.volumeUsd30d),
        prescreen: result && screen ? {
          block: screen.block, outcome: outcome(result), senderDependent: result.senderDependent,
          gapBps: gaps.length ? gaps.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a) : null, directions,
        } : null,
        latestProbe: record ? probe(record) : null,
      }
    }),
  }
  const text = JSON.stringify(feed) + '\n'
  const bytes = Buffer.byteLength(text)
  if (bytes > maxBytes) throw new Error(`web-feed.json would be ${bytes} bytes, over the ${maxBytes} limit`)
  await writeAtomic(join(data, 'web-feed.json'), text)
  return { pools: feed.pools.length, bytes }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pools, bytes } = await writeFeed()
  console.log(`Wrote data/web-feed.json: ${pools} pools, ${bytes} bytes`)
}
