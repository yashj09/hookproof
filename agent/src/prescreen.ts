import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { decodeAbiParameters, decodeFunctionResult, keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem'
import {
  baseRpc, quoter, router, routedFlow, RpcError, usdc, weth,
  type HookedPool, type PoolKey, type ScanSummary,
} from './base.js'
import { coreSim, ethUsd, gapBps, lensCode, type CoreResult } from './coresim.js'
import { data, readJson, writeAtomic, writeJson } from './data.js'
import { measure, probeCode, revertReason, revertText, type Measurement } from './probe.js'
import { quoteAbi, quoteCalldata } from './quote.js'

// gapBps: how far this path's output is below the hookless re-run, in basis points. Null when either side did not complete.
export type PathResult = { path: string; sender: Address; from: Address; result: Measurement; gapBps: number | null }

export type DirectionResult = {
  zeroForOne: boolean
  amountIn: string
  quoter: { ok: true; out: string } | { ok: false; revert: string; reason: string }
  // CoreSim: the same swap on the same state with the hook left out.
  core: CoreResult
  quoterGapBps: number | null
  paths: PathResult[]
  // Outcomes differ between the helper's sender paths on identical state.
  pathsDiffer: boolean
  // V4Quoter disagrees with the fresh-address path for a reason other than its refusal of partial fills.
  quoterDiffers: boolean
  partialFill: boolean
}

export type PoolPrescreen = {
  poolId: Hex
  key: PoolKey
  hookCodeHash: Hex
  directions: DirectionResult[]
  // Two senders that both completed the swap got different deltas.
  amountsDiffer: boolean
  senderDependent: boolean
  notes: string
}

export type PrescreenFile = {
  block: number
  scanToBlock: number
  helperCodeHash: Hex
  lensCodeHash: Hex
  // Spot price at `block` from the hookless ETH/USDC 0.05% pool, used to size probes.
  ethUsd: number
  origins: Address[]
  freshSender: Address
  settlers: Address[]
  symbols: Record<Address, string>
  pools: PoolPrescreen[]
}

const origins: Address[] = ['0x00000000000000000000000000000000000a11ce', '0x0000000000000000000000000000000000000b0b']
const maxPools = Number(process.env.HOOKPROOF_PRESCREEN_POOLS ?? 40)
const maxSettlers = 3

// One note per distinct gap among the completing paths, naming who got it.
function gapNotes(name: string, result: DirectionResult): string[] {
  const byGap = new Map<number, string[]>()
  for (const path of result.paths) {
    if (path.gapBps !== null) byGap.set(path.gapBps, [...byGap.get(path.gapBps) ?? [], path.path])
  }
  return [...byGap].filter(([gap]) => Math.abs(gap) >= 0.01).map(([gap, paths]) =>
    `${name}: ${paths.length === result.paths.length ? 'every sender path' : paths.join(', ')} returned ${Math.abs(gap).toFixed(2)} bps ${gap > 0 ? 'less' : 'more'} than the hookless re-run`)
}

async function main() {
  const poolsPath = join(data, 'hooked-pools.json')
  const [rpc, pools, scan, code, lens] = await Promise.all([
    baseRpc(),
    readJson<HookedPool[]>(poolsPath),
    readJson<ScanSummary>(join(data, 'scan-summary.json')),
    probeCode(),
    lensCode(),
  ])
  const targets = pools.filter(pool => routedFlow(pool) > 0).slice(0, maxPools)
  if (!targets.length) throw new Error('No hooked pools with observed routed flow')
  const settlers = scan.settlers.filter(settler => settler.hookedSwaps > 0).slice(0, maxSettlers).map(settler => settler.address)
  if (!settlers.length) settlers.push(scan.settlers[0].address)
  const freshSender = toHex(randomBytes(20)) as Address
  // A few blocks behind the tip, so every load-balanced backend already has the state.
  const block = Number(await rpc<Hex>('eth_blockNumber', [])) - 3
  const tag = toHex(block)

  const senders: { path: string; sender: Address; from: Address }[] = [
    { path: 'UniversalRouter', sender: router, from: origins[0] },
    { path: 'UniversalRouter, second origin', sender: router, from: origins[1] },
    ...settlers.map((sender, index) => ({ path: `0x Settler ${index + 1}`, sender, from: origins[0] })),
    { path: 'fresh address', sender: freshSender, from: origins[0] },
    { path: 'fresh address, second origin', sender: freshSender, from: origins[1] },
  ]

  // Public nodes sometimes answer a pinned-block call from a backend that has not imported the block yet.
  async function settled<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call()
      } catch (error) {
        if (attempt === 5 || !(error instanceof RpcError) || !/not found|unknown block|missing trie|state .* not available/i.test(error.message)) throw error
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
    }
  }

  const decimals = new Map<Address, Promise<number>>()
  function tokenDecimals(currency: Address): Promise<number> {
    if (currency === zeroAddress) return Promise.resolve(18)
    let pending = decimals.get(currency)
    if (!pending) {
      // decimals()
      pending = settled(() => rpc<Hex>('eth_call', [{ to: currency, data: '0x313ce567' }, tag]))
        .then(result => result.length === 66 && BigInt(result) <= 36n ? Number(result) : 18, () => 18)
      decimals.set(currency, pending)
    }
    return pending
  }

  async function direction(key: PoolKey, zeroForOne: boolean, amountIn: bigint): Promise<DirectionResult> {
    const quote = settled(() => rpc<Hex>('eth_call', [{ from: origins[0], to: quoter, data: quoteCalldata(key, zeroForOne, amountIn) }, tag]))
      .then(response => {
        const [out] = decodeFunctionResult({ abi: quoteAbi, functionName: 'quoteExactInputSingle', data: response })
        return { ok: true as const, out: out.toString() }
      }, (error: unknown) => {
        if (!(error instanceof RpcError) || !/revert/i.test(error.message)) throw error
        const revert = revertText(error)
        return { ok: false as const, revert, reason: revertReason(revert) }
      })
    const [core, quoterResult, ...results] = await Promise.all([
      settled(() => coreSim(rpc, lens, key, zeroForOne, amountIn, block)),
      quote,
      ...senders.map(({ sender, from }) => settled(() => measure(rpc, code, sender, from, key, zeroForOne, amountIn, block))),
    ])
    const gap = (out: string | false) => core.ok && out !== false ? gapBps(BigInt(core.out), BigInt(out)) : null
    const paths = senders.map((sender, index) => ({ ...sender, result: results[index], gapBps: gap(results[index].ok && results[index].out) }))
    const outcome = (result: Measurement) => result.ok ? `${result.amount0}/${result.amount1}` : `revert ${result.revert}`
    const pathsDiffer = new Set(results.map(outcome)).size > 1
    const fresh = results[results.length - 2]
    const partialFill = results.some(result => result.ok && !result.filled)
    // V4Quoter reverts by design when the input is not fully consumed; that is not sender-dependent.
    const quoterRefusesPartial = !quoterResult.ok && fresh.ok && !fresh.filled && quoterResult.reason.startsWith('V4Quoter NotEnoughLiquidity')
    const quoterDiffers = !quoterRefusesPartial &&
      (quoterResult.ok !== fresh.ok || (quoterResult.ok && fresh.ok && quoterResult.out !== fresh.out))
    return {
      zeroForOne, amountIn: amountIn.toString(), quoter: quoterResult, core, quoterGapBps: gap(quoterResult.ok && quoterResult.out),
      paths, pathsDiffer, quoterDiffers, partialFill,
    }
  }

  async function pool(target: HookedPool): Promise<PoolPrescreen> {
    const { key } = target
    const base = (currency: Address) => currency === zeroAddress || currency === weth ? 10n ** 15n : currency === usdc ? 10n ** 6n : null
    const baseIsOne = base(key.currency0) === null && base(key.currency1) !== null
    const zeroForOne = !baseIsOne
    const input = zeroForOne ? key.currency0 : key.currency1
    const amountIn = base(input) ?? 10n ** BigInt(await tokenDecimals(input))
    const first = await direction(key, zeroForOne, amountIn)
    const completed = first.paths.find(path => path.result.ok)?.result
    const received = first.quoter.ok ? BigInt(first.quoter.out) : completed?.ok ? BigInt(completed.out) : 0n
    const output = zeroForOne ? key.currency1 : key.currency0
    // The reverse leg sells what the first leg bought, so both legs are the same economic size.
    const reverseIn = received > 0n ? received : base(output) ?? 10n ** BigInt(await tokenDecimals(output))
    const second = await direction(key, !zeroForOne, reverseIn)
    const directions = [first, second]
    const notes = directions.flatMap(result => {
      const name = result.zeroForOne ? '0→1' : '1→0'
      const succeeded = result.paths.filter(path => path.result.ok).map(path => path.path)
      const reasons = [...new Set(result.paths.flatMap(path => path.result.ok ? [] : [path.result.reason]))].join(' / ')
      return [
        result.pathsDiffer && succeeded.length && succeeded.length < result.paths.length
          ? `${name}: only ${succeeded.join(', ')} returned a delta; the other sender paths reverted (${reasons})` : null,
        result.pathsDiffer && succeeded.length === result.paths.length ? `${name}: deltas differ across sender paths` : null,
        result.pathsDiffer && !succeeded.length ? `${name}: sender paths reverted for different reasons (${reasons})` : null,
        !result.pathsDiffer && !succeeded.length ? `${name}: every sender path reverted (${reasons})` : null,
        result.quoterDiffers ? `${name}: V4Quoter differs from the fresh-address path` : null,
        !result.quoter.ok ? `${name}: V4Quoter reverted (${result.quoter.reason})` : null,
        result.partialFill ? `${name}: the pool filled only part of the input` : null,
        !result.core.ok ? `${name}: the hookless re-run reverted (${result.core.reason})` : null,
        ...gapNotes(name, result),
      ].filter(note => note !== null)
    })
    const amountsDiffer = directions.some(result =>
      new Set(result.paths.flatMap(path => path.result.ok ? [`${path.result.amount0}/${path.result.amount1}`] : [])).size > 1)
    return {
      poolId: target.poolId,
      key,
      hookCodeHash: keccak256(await rpc<Hex>('eth_getCode', [key.hooks, tag])),
      directions,
      amountsDiffer,
      senderDependent: directions.some(result => result.pathsDiffer || result.quoterDiffers),
      notes: notes.join('; ') || 'identical output on every sender path and from V4Quoter, both directions',
    }
  }

  const results: PoolPrescreen[] = []
  for (let index = 0; index < targets.length; index += 3) {
    results.push(...await Promise.all(targets.slice(index, index + 3).map(pool)))
  }

  const symbols: Record<Address, string> = { [zeroAddress]: 'ETH' }
  const tokens = [...new Set(targets.flatMap(target => [target.key.currency0, target.key.currency1]))].filter(token => token !== zeroAddress)
  await Promise.all(tokens.map(async token => {
    try {
      // symbol()
      const result = await rpc<Hex>('eth_call', [{ to: token, data: '0x95d89b41' }, tag])
      symbols[token] = decodeAbiParameters([{ type: 'string' }], result)[0].replace(/[^\x20-\x7e]|[|`]/g, '').slice(0, 16)
    } catch {
      // Tokens without a string symbol() keep their address in the report.
    }
  }))

  const file: PrescreenFile = {
    block, scanToBlock: scan.toBlock, helperCodeHash: keccak256(code), lensCodeHash: keccak256(lens),
    ethUsd: await settled(() => ethUsd(rpc, lens, block)), origins, freshSender, settlers, symbols, pools: results,
  }
  await writeJson(join(data, 'prescreen.json'), file)

  const byId = new Map(results.map(result => [result.poolId, result]))
  for (const entry of pools) {
    const result = byId.get(entry.poolId)
    if (!result) continue
    const [first] = result.directions
    const out = (name: string) => {
      const found = first.paths.find(path => path.path === name)!.result
      return found.ok ? found.out : null
    }
    entry.prescreen = {
      block,
      amountIn: first.amountIn,
      quoterOut: first.quoter.ok ? first.quoter.out : '0',
      routerPathOut: out('UniversalRouter'),
      freshPathOut: out('fresh address'),
      coreOut: first.core.ok ? first.core.out : null,
      senderDependent: result.senderDependent,
      notes: `${first.zeroForOne ? '0→1' : '1→0'} shown; ${result.notes}`,
    }
  }
  await writeAtomic(poolsPath, '[\n' + pools.map(entry => JSON.stringify(entry)).join(',\n') + '\n]\n')

  const directions = results.flatMap(result => result.directions)
  const count = (test: (result: DirectionResult) => boolean) => directions.filter(test).length
  console.log(`Pre-screen at Base block ${block}: ${results.length} pools, ${directions.length} directions, ${senders.length} sender paths each plus V4Quoter`)
  console.log(`Sender paths: UniversalRouter ${router}, Settlers ${settlers.join(', ')}, fresh ${freshSender}; origins ${origins.join(', ')}`)
  console.log(`Directions where every path returned a delta: ${count(result => result.paths.every(path => path.result.ok))}; every path reverted: ${count(result => result.paths.every(path => !path.result.ok))}; V4Quoter reverted: ${count(result => !result.quoter.ok)}`)
  console.log(`Directions where sender paths differ: ${count(result => result.pathsDiffer)}; where V4Quoter differs from the fresh path: ${count(result => result.quoterDiffers)}`)
  const gaps = directions.flatMap(result => result.paths.flatMap(path => path.gapBps === null ? [] : [path.gapBps]))
  console.log(`Hookless re-run (CoreSim) completed in ${count(result => result.core.ok)} directions; completing sender paths below it by more than 1 bp: ${gaps.filter(gap => gap > 1).length} of ${gaps.length}; above it by more than 1 bp: ${gaps.filter(gap => gap < -1).length}`)
  console.log(`Pools flagged senderDependent: ${results.filter(result => result.senderDependent).length}`)
  for (const result of results.filter(result => result.senderDependent)) console.log(`  ${result.poolId} hook ${result.key.hooks}: ${result.notes}`)
}

await main().catch((error: Error) => {
  console.error(error.message)
  // Exit at once: other log workers would otherwise keep fetching after a failure.
  process.exit(1)
})
