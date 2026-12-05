import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  createPublicClient, createWalletClient, decodeErrorResult, decodeEventLog, encodeFunctionData, erc20Abi, formatUnits, http, parseAbi,
  toFunctionSelector, toHex, zeroAddress, type Account, type Address, type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'
import {
  baseRpc, manager, routedFlow, rpcUrl, RpcError, setting, usdc, weth,
  type HookedPool, type PoolKey, type Rpc,
} from './base.js'
import { forkDeploymentPath, isAnvil, type ForkDeployment } from './contracts.js'
import { coreSim, ethUsd, gapBps, lensCode } from './coresim.js'
import { data, readJson } from './data.js'
import { writeFeed } from './feed.js'
import { compare, hypothesise, type Comparison, type Evidence, type Hypothesis } from './hypothesis.js'
import type { DirectionResult, PoolPrescreen, PrescreenFile } from './prescreen.js'
import { revertReason } from './probe.js'
import { isNativeToken, mintStandIn, standIn, type StandIn } from './standin.js'

const verifierAbi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct Verdict { address hook; bytes32 poolId; uint64 blockNumber; uint32 probeId; bool zeroForOne; uint128 amountIn; uint128 quoterOut; uint128 routerOut; uint128 freshOut; uint128 actualOut; uint128 coreOut; int256 takeVsCore; uint16 takeBps; uint8 flags; }',
  'function probe(PoolKey key, bool zeroForOne, uint128 amountIn, bytes hookData) payable returns (uint32 probeId)',
  'function latest(address hook) view returns (Verdict)',
  'function pathFailures(uint32 probeId) view returns (uint8)',
  'function deliveredOut(uint32 probeId) view returns (uint128)',
  'function realPath(uint32 probeId) view returns (uint8)',
  'event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)',
])
const wethAbi = parseAbi(['function deposit() payable'])

const flagNames = ['SENDER_DISCRIMINATION', 'QUOTE_MISMATCH', 'TAKE_OVER_CORE', 'EXCEEDS_DECLARED']
const failureNames = ['V4Quoter', 'UniversalRouter', 'fresh address']
const bits = (value: number, names: string[]) => names.filter((_, index) => value & (1 << index))
const verifierErrors = Object.fromEntries([
  'InvalidAmountIn()', 'WrongNativeValue()', 'InsufficientObservationGas()', 'InvalidSwapDelta()', 'ReentrantCall()', 'UnexpectedObservation()',
].map(error => [toFunctionSelector(error), error]))
const bothFailedAbi = parseAbi(['error BothSwapPathsFailed(bytes freshReason, bytes routerReason)'])

function probeRevert(data: Hex | undefined, message: string): string {
  if (!data || data === '0x') return message.slice(0, 160)
  const selector = data.slice(0, 10)
  if (verifierErrors[selector]) return `ProbeVerifier reverted with ${verifierErrors[selector]}`
  try {
    const [fresh, routed] = decodeErrorResult({ abi: bothFailedAbi, data }).args
    return `both real swap paths failed: fresh proxy (${revertReason(fresh)}), UniversalRouter (${revertReason(routed)})`
  } catch {
    return revertReason(data)
  }
}
// ERC-1967 implementation slot.
const implementationSlot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const probeGas = 8_000_000n

export type ProbeRecord = {
  time: string
  mode: 'dry-run' | 'live'
  run: string
  rpcHost: string
  verifier: Address
  prober: Address
  poolId: Hex
  hook: Address
  key: PoolKey
  pair: string
  zeroForOne: boolean
  amountIn: string
  usd: number | null
  rank: { score: number; reasons: string[] }
  sizing: string
  // Dry runs only: Base-native tokens (code 0xef) that anvil cannot execute and that were replaced by a plain ERC-20 on the fork.
  forkStandIns?: StandIn[]
  hypothesis: Hypothesis
} & ({
  outcome: 'verdict'
  txHash: Hex
  gasUsed: string
  // L2 execution gas only; the L1 data fee is not in the receipt fields used here.
  gasUsd: number
  verdict: {
    blockNumber: number; probeId: number; quoterOut: string; routerOut: string; freshOut: string; actualOut: string; coreOut: string
    takeVsCore: string; takeBps: number; flags: number
  }
  // Take to 0.01 bp, recomputed from coreOut and actualOut; the on-chain takeBps is floored to a whole bp.
  takeBpsExact: number
  flags: string[]
  refusedPaths: string[]
  // ProbeVerifier.pathFailures: bit 1 V4Quoter, 2 UniversalRouter, 4 fresh proxy; the paths that reverted in the dry runs.
  pathFailures: number
  // Output tokens that reached the prober, by balance difference. Below actualOut when the token charges on transfer.
  deliveredOut: string
  // ProbeVerifier.realPath: who made the real swap. UniversalRouter only when the hook refused the fresh proxy.
  realPath: 'fresh proxy' | 'UniversalRouter'
  // The hookless re-run repeated by eth_call on the block before the probe. Equal unless an earlier transaction in the probe's block moved the pool.
  replay: { block: number; coreOut: string | null; matches: boolean }
  comparison: Comparison
  note: string
} | {
  outcome: 'refused'
  reason: string
  note: string
})

type Candidate = {
  pool: HookedPool
  screen: PoolPrescreen
  direction: DirectionResult
  input: Address
  output: Address
  gap: number | null
  score: number
  reasons: string[]
  forced: boolean
}

const { values: flags } = parseArgs({
  options: {
    'dry-run': { type: 'boolean' }, live: { type: 'boolean' }, rpc: { type: 'string' }, verifier: { type: 'string' },
    count: { type: 'string', default: '3' }, pool: { type: 'string', multiple: true, default: [] },
    'max-usd': { type: 'string' }, 'budget-usd': { type: 'string' }, inputs: { type: 'string', default: 'eth,usdc,weth' },
    'per-hook': { type: 'string', default: '1' },
  },
})

const probesPath = join(data, 'probes.jsonl')
const usdText = (value: number | null) => value === null ? 'unpriced' : `$${value.toFixed(2)}`
const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-6)}`
const percent = (value: number) => `${value.toFixed(2)} bps (${(value / 100).toFixed(2)}%)`

async function readProbes(): Promise<ProbeRecord[]> {
  try {
    return (await readFile(probesPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as ProbeRecord)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return []
  }
}

const completing = (direction: DirectionResult) => direction.paths.filter(path => path.gapBps !== null)

function poolGap(screen: PoolPrescreen): number | null {
  const gaps = screen.directions.flatMap(direction => completing(direction).map(path => path.gapBps!))
  return gaps.length ? gaps.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a) : null
}

// Routed flow says how many strangers a result matters to; anomalies say where a paid probe adds to the free pre-screen;
// staleness spreads repeat runs across pools.
function rank(
  pools: HookedPool[], screen: PrescreenFile, history: ProbeRecord[], inputs: Set<Address>, forced: Set<string>,
): Candidate[] {
  const byId = new Map(pools.map(pool => [pool.poolId, pool]))
  const maxFlow = Math.max(1, ...screen.pools.flatMap(entry => byId.has(entry.poolId) ? [routedFlow(byId.get(entry.poolId)!)] : []))
  const lastProbe = new Map<string, number>()
  for (const probe of history) lastProbe.set(probe.poolId, Date.parse(probe.time))
  const candidates: Candidate[] = []
  for (const entry of screen.pools) {
    const pool = byId.get(entry.poolId)
    if (!pool) continue
    const isForced = forced.has(entry.poolId)
    const inputOf = (direction: DirectionResult) => direction.zeroForOne ? entry.key.currency0 : entry.key.currency1
    // A forced pool is probed in the direction UniversalRouter can swap, whatever the input token is.
    const direction = entry.directions.find(direction => inputs.has(inputOf(direction)))
      ?? (isForced ? entry.directions.find(direction => direction.paths[0].result.ok) ?? entry.directions[0] : undefined)
    if (!direction) continue
    const input = inputOf(direction)
    const gap = poolGap(entry)
    const reasons: string[] = []
    const flow = routedFlow(pool)
    let score = 40 * Math.log10(1 + flow) / Math.log10(1 + maxFlow)
    reasons.push(`${flow.toLocaleString('en-US')} routed swaps in 30 days`)
    if (gap !== null && Math.abs(gap) >= 0.01) {
      score += 25 * Math.min(Math.abs(gap), 500) / 500
      reasons.push(`pre-screen gap ${gap} bps to the hookless re-run`)
    }
    if (entry.senderDependent) {
      score += 15
      reasons.push('pre-screen outcome depends on the sender')
    }
    const blocked = entry.directions.filter(result => result.core.ok && BigInt(result.core.out) > 0n && result.paths.every(path => !path.result.ok)).length
    if (blocked) {
      score += 8
      reasons.push(`every sender reverted in ${blocked} direction${blocked > 1 ? 's' : ''} the hookless re-run can fill`)
    }
    if (entry.directions.some(result => result.quoterDiffers)) {
      score += 10
      reasons.push('V4Quoter disagrees with the fresh-address path')
    } else if (direction.quoter.ok === false && direction.paths.some(path => path.result.ok)) {
      score += 4
      reasons.push('V4Quoter reverts where a sender path completes')
    }
    const last = lastProbe.get(entry.poolId)
    const stale = last === undefined ? 10 : Math.min(10, (Date.now() - last) / 86_400_000 * 10)
    score += stale
    reasons.push(last === undefined ? 'never probed in this mode' : `last probed ${((Date.now() - last) / 3_600_000).toFixed(1)} h ago`)
    candidates.push({
      pool, screen: entry, direction, input, output: direction.zeroForOne ? entry.key.currency1 : entry.key.currency0,
      gap, score: Math.round(score * 10) / 10, reasons, forced: isForced,
    })
  }
  return candidates.sort((a, b) => Number(b.forced) - Number(a.forced) || b.score - a.score)
}

function describe(record: ProbeRecord & { outcome: 'verdict' }, symbols: { in: string; out: string }, decimals: { in: number; out: number }): string {
  const { verdict } = record
  const amount = (value: string, unit: number, symbol: string) => `${formatUnits(BigInt(value), unit)} ${symbol}`
  const refused = new Set(record.refusedPaths)
  const take = record.takeBpsExact
  const parts = [
    `Probe ${verdict.probeId} at Base block ${verdict.blockNumber} swapped ${amount(record.amountIn, decimals.in, symbols.in)} (${usdText(record.usd)}) into pool ${short(record.poolId)} through hook ${record.hook}${record.realPath === 'UniversalRouter' ? ', executing through UniversalRouter because the fresh address was refused' : ''}.`,
    BigInt(verdict.coreOut) === 0n
      ? `The swap returned ${amount(verdict.actualOut, decimals.out, symbols.out)}; the hookless re-run of the same pre-swap state returns nothing, so there is no take to state.`
      : Math.abs(take) < 0.01
        ? `The swap returned ${amount(verdict.actualOut, decimals.out, symbols.out)}, the same as an exact hookless re-run of the same pre-swap state.`
        : `The swap returned ${amount(verdict.actualOut, decimals.out, symbols.out)}, ${percent(Math.abs(take))} ${take > 0 ? 'below' : 'above'} an exact hookless re-run of the same pre-swap state (${amount(verdict.coreOut, decimals.out, symbols.out)}).`,
    refused.has('UniversalRouter') && refused.has('fresh address') ? 'On that state the hook refused both UniversalRouter and a fresh address in the dry runs.'
      : refused.has('fresh address') ? `On that state UniversalRouter was offered ${amount(verdict.routerOut, decimals.out, symbols.out)} and a fresh address was refused.`
        : refused.has('UniversalRouter') ? `On that state a fresh address was offered ${amount(verdict.freshOut, decimals.out, symbols.out)} and UniversalRouter was refused.`
          : record.flags.includes('SENDER_DISCRIMINATION') ? `On that state UniversalRouter was offered ${amount(verdict.routerOut, decimals.out, symbols.out)} and a fresh address ${amount(verdict.freshOut, decimals.out, symbols.out)}: different outputs for different senders.`
            : 'On that state UniversalRouter and a fresh address were offered the same output.',
    refused.has('V4Quoter') ? 'V4Quoter reverted on this swap, so there is no quote to compare.'
      : record.flags.includes('QUOTE_MISMATCH') ? `V4Quoter quoted ${amount(verdict.quoterOut, decimals.out, symbols.out)}, which differs from the executed output.`
        : 'V4Quoter quoted the executed output.',
    record.deliveredOut === verdict.actualOut ? ''
      : `The prober received ${amount(record.deliveredOut, decimals.out, symbols.out)}, not the ${amount(verdict.actualOut, decimals.out, symbols.out)} the pool paid out; the difference left in the token transfer, after the swap.`,
    record.flags.includes('EXCEEDS_DECLARED') ? 'The take is above the fee bonded for this pool in HookBond.' : '',
    `Prediction (${record.hypothesis.from === 'llm' ? `${record.hypothesis.model} from the hook source` : 'pre-screen baseline, no model'}): take ${record.comparison.take.predictedBps} bps, ${record.comparison.senders.predicted ? 'senders treated differently' : 'senders treated alike'}. Measured: take ${take} bps, ${record.comparison.senders.measured ? 'senders treated differently' : 'senders treated alike'}. The prediction was ${record.comparison.result}.`,
  ]
  return parts.filter(Boolean).join(' ')
}

async function main() {
  const live = flags.live === true
  if (live && flags['dry-run']) throw new Error('Pass either --live or --dry-run, not both')
  const mode = live ? 'live' : 'dry-run'
  const maxUsd = Number(flags['max-usd'] ?? await setting('PROBE_MAX_USD') ?? 3)
  const budgetUsd = Number(flags['budget-usd'] ?? await setting('PROBE_BUDGET_USD') ?? 50)
  const count = Number(flags.count)
  const perHook = Number(flags['per-hook'])
  if (![maxUsd, budgetUsd, count, perHook].every(value => Number.isFinite(value) && value > 0)) throw new Error('Budgets, --count and --per-hook must be positive numbers')

  let fork: ForkDeployment | undefined
  if (!live) fork = await readJson<ForkDeployment>(forkDeploymentPath).catch(() => undefined)
  const url = flags.rpc ?? (live ? await rpcUrl() : fork?.rpc ?? 'http://127.0.0.1:8545')
  const anvil = await isAnvil(url)
  if (!live && !anvil) throw new Error(`${url} is not an anvil node. A dry run only talks to a local anvil fork; pass --live to use Base mainnet.`)
  if (live && anvil) throw new Error(`${url} is an anvil node; drop --live for a dry run`)
  const verifierFlag = flags.verifier ?? (live ? await setting('PROBE_VERIFIER_ADDRESS') : fork?.rpc === url ? fork.verifier : undefined)
  if (!verifierFlag) throw new Error(live ? 'Set PROBE_VERIFIER_ADDRESS or pass --verifier' : 'Pass --verifier, or deploy to the fork first with `pnpm fork:deploy`')
  const verifier = verifierFlag as Address

  const rpc = await baseRpc(url)
  const transport = http(url, { retryCount: 5, retryDelay: 1000, timeout: 120_000 })
  const reader = createPublicClient({ chain: base, transport })
  let account: Account | Address
  if (live) {
    const key = await setting('PROBER_PRIVATE_KEY')
    if (!key) throw new Error('PROBER_PRIVATE_KEY is not set')
    account = privateKeyToAccount((key.startsWith('0x') ? key : `0x${key}`) as Hex)
  } else {
    // The fork's own unlocked dev account signs inside anvil; a dry run never loads a key.
    account = (await rpc<Address[]>('eth_accounts', []))[0]
  }
  const prober = typeof account === 'string' ? account : account.address
  const wallet = createWalletClient({ account, chain: base, transport })
  if (await reader.getCode({ address: verifier }) === undefined) throw new Error(`No contract at ProbeVerifier address ${verifier} on ${rpc.host}`)

  const [pools, screen, lens, history] = await Promise.all([
    readJson<HookedPool[]>(join(data, 'hooked-pools.json')),
    readJson<PrescreenFile>(join(data, 'prescreen.json')),
    lensCode(),
    readProbes(),
  ])
  const run = new Date().toISOString()
  const allowed = new Set<Address>(flags.inputs!.split(',').map(name => {
    const token = { eth: zeroAddress, usdc, weth }[name.trim().toLowerCase()]
    if (!token) throw new Error(`Unknown input token ${name}; use eth, usdc or weth`)
    return token as Address
  }))
  const forced = new Set(flags.pool!.map(id => id.toLowerCase()))
  const unknown = [...forced].filter(id => !screen.pools.some(pool => pool.poolId === id))
  if (unknown.length) throw new Error(`Not in the pre-screen: ${unknown.join(', ')}. Run \`pnpm prescreen\` with a larger HOOKPROOF_PRESCREEN_POOLS.`)
  const ranked = rank(pools, screen, history.filter(probe => probe.mode === mode), allowed, forced)
  const price = await ethUsd(rpc, lens, 'latest')
  const usdPrice = (token: Address) => token === usdc ? 1 : token === zeroAddress || token === weth ? price : null
  const unit = (token: Address) => token === usdc ? 6 : 18
  // A live budget holds across runs; every dry run starts from a fresh fork.
  let spent = live ? history.filter(probe => probe.mode === 'live').reduce((sum, probe) => sum + (probe.usd ?? 0) + (probe.outcome === 'verdict' ? probe.gasUsd : 0), 0) : 0

  console.log(`Hookproof probe agent, ${mode} on ${rpc.host} (block ${Number(await rpc<Hex>('eth_blockNumber', []))})`)
  console.log(`ProbeVerifier ${verifier}; prober ${prober}; ETH $${price.toFixed(2)}`)
  console.log(`Budget: ${usdText(maxUsd)} per probe, ${usdText(budgetUsd)} total, ${usdText(spent)} already spent; ${count} probes wanted`)
  console.log(`Candidates: ${ranked.length} of ${screen.pools.length} pre-screened pools (block ${screen.block}) have an allowed input side${forced.size ? ` or were named with --pool` : ''}`)
  console.log('\nTop of the queue:')
  for (const candidate of ranked.slice(0, 8)) {
    console.log(`  ${candidate.score.toFixed(1).padStart(5)}  ${short(candidate.pool.poolId)}  hook ${candidate.pool.key.hooks}  ${candidate.reasons.join('; ')}`)
  }

  const symbol = (token: Address) => screen.symbols[token] ?? short(token)
  const decimalsOf = async (token: Address) => token === zeroAddress ? 18
    : await reader.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }).catch(() => 18)
  const balanceOf = (token: Address, owner: Address) => token === zeroAddress ? reader.getBalance({ address: owner })
    : reader.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
  const mined = (hash: Hex) => reader.waitForTransactionReceipt({ hash, timeout: 120_000 })

  // Fork only: move tokens out of the PoolManager's own reserves so the dev account can pay for a probe.
  const standIns = new Map<Address, StandIn>()
  async function dealOnFork(token: Address, amount: bigint) {
    if (token === zeroAddress) return
    if (standIns.has(token)) return mintStandIn(rpc, token, prober, amount)
    if (token === weth) {
      await mined(await wallet.writeContract({ address: weth, abi: wethAbi, functionName: 'deposit', value: amount }))
      return
    }
    const before = await rpc<Hex>('eth_getBalance', [manager, 'latest'])
    await rpc('anvil_impersonateAccount', [manager])
    const hash = await rpc<Hex>('eth_sendTransaction', [{
      from: manager, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [prober, amount] }),
    }])
    await mined(hash)
    await rpc('anvil_stopImpersonatingAccount', [manager])
    // The impersonated transfer paid gas from the manager's ETH; put it back so native reserves are untouched.
    await rpc('anvil_setBalance', [manager, before])
  }

  async function size(candidate: Candidate): Promise<{ amountIn: bigint; usd: number | null; why: string } | string> {
    const { key } = candidate.pool
    const tokenUsd = usdPrice(candidate.input)
    // Gas counts against the budget too, so each probe sets aside the cost of its full gas limit at three times the base fee.
    const gasCeilingUsd = Number(probeGas * ((await reader.getBlock()).baseFeePerGas ?? 0n) * 3n) / 1e18 * price
    const remaining = budgetUsd - spent - gasCeilingUsd
    if (tokenUsd === null) {
      // Only reachable for a pool named with --pool. Real money never goes into a swap the USD budget cannot bound.
      if (live) return `input token ${symbol(candidate.input)} has no USD price, so the budget cannot bound it; live probes take ETH, WETH or USDC only`
      return { amountIn: BigInt(candidate.direction.amountIn), usd: null, why: 'input token has no USD price; used the pre-screen amount, outside the USD budget' }
    }
    if (remaining < 0.5) return `budget exhausted (${usdText(spent)} of ${usdText(budgetUsd)} spent, ${usdText(gasCeilingUsd)} set aside for gas, and no probe goes below $0.50)`
    // Bigger probes go to higher-ranked pools; nothing goes below $0.50, where rounding dominates the bps.
    let usd = Math.min(maxUsd - gasCeilingUsd, remaining, Math.max(0.5, Math.round(maxUsd * candidate.score) / 100))
    for (let halvings = 0; ; halvings++) {
      const amountIn = BigInt(Math.round(usd / tokenUsd * 10 ** unit(candidate.input)))
      const [full, tenth] = await Promise.all([
        coreSim(rpc, lens, key, candidate.direction.zeroForOne, amountIn, 'latest'),
        coreSim(rpc, lens, key, candidate.direction.zeroForOne, amountIn / 10n, 'latest'),
      ])
      if (!full.ok || !tenth.ok) return `the hookless re-run reverted at ${usdText(usd)}`
      if (BigInt(full.out) === 0n || BigInt(tenth.out) === 0n || !full.filled) return `the pool cannot fill ${usdText(usd)} on the hookless re-run`
      // Price impact: how far the full-size output falls short of ten times the tenth-size output.
      const impact = gapBps(BigInt(tenth.out) * 10n, BigInt(full.out)) ?? 0
      if (impact <= 100) return { amountIn, usd, why: `${usdText(usd)} from rank score ${candidate.score}; hookless price impact ${impact.toFixed(1)} bps${halvings ? ` after ${halvings} halving${halvings > 1 ? 's' : ''}` : ''}` }
      if (halvings === 4 || usd / 2 < 0.25) return `price impact ${impact.toFixed(0)} bps even at ${usdText(usd)}; pool too thin for a clean measurement`
      usd /= 2
    }
  }

  let done = 0
  const perHookCount = new Map<Address, number>()
  for (const candidate of ranked) {
    if (done >= count) break
    const { key } = candidate.pool
    const { zeroForOne } = candidate.direction
    if (!candidate.forced && (perHookCount.get(key.hooks) ?? 0) >= perHook) continue
    const pair = `${symbol(candidate.input)} → ${symbol(candidate.output)}`
    console.log(`\n── ${pair}, pool ${candidate.pool.poolId}, hook ${key.hooks}${candidate.forced ? ' (named with --pool)' : ''}`)
    console.log(`   rank ${candidate.score}: ${candidate.reasons.join('; ')}`)

    if (!live) {
      for (const token of [key.currency0, key.currency1]) {
        if (token === zeroAddress || standIns.has(token) || !await isNativeToken(rpc, token)) continue
        standIns.set(token, await standIn(rpc, token, symbol(token), [manager, key.hooks]))
        console.log(`   fork stand-in: ${symbol(token)} (${token}) is a Base-native token (code 0xef) that anvil cannot execute; replaced on the fork by a plain ERC-20 with the real decimals, supply and PoolManager and hook balances of block ${standIns.get(token)!.forkBlock}`)
      }
    }
    const used = [key.currency0, key.currency1].flatMap(token => standIns.get(token) ?? [])

    const sized = await size(candidate)
    if (typeof sized === 'string') {
      console.log(`   skipped: ${sized}`)
      if (sized.startsWith('budget exhausted')) break
      continue
    }
    const { amountIn, usd } = sized
    console.log(`   size: ${formatUnits(amountIn, await decimalsOf(candidate.input))} ${symbol(candidate.input)}; ${sized.why}`)

    const stored = BigInt(await rpc<Hex>('eth_getStorageAt', [key.hooks, implementationSlot, 'latest']))
    const implementation = stored ? toHex(stored, { size: 20 }) : null
    const evidence: Evidence = {
      hook: key.hooks, permissions: candidate.pool.hookPermissions, fee: key.fee, prescreenGapBps: candidate.gap,
      senderDependent: candidate.screen.senderDependent, notes: candidate.screen.notes,
    }
    const hypothesis = await hypothesise(evidence, implementation)
    if (hypothesis.skipped) console.log(`   LLM hypothesis skipped: ${hypothesis.skipped}`)
    console.log(`   hypothesis (${hypothesis.from}${hypothesis.model ? `, ${hypothesis.model}` : ''}${hypothesis.source ? `, ${hypothesis.source.files} source files from ${hypothesis.source.origin}` : ''}): take ${hypothesis.prediction.expectedTakeBps} bps; senders ${hypothesis.prediction.treatsSendersDifferently ? 'treated differently' : 'treated alike'}; swap callbacks ${hypothesis.prediction.swapPermissions.join(', ') || 'none'}; confidence ${hypothesis.prediction.confidence}`)
    if (hypothesis.from === 'llm') console.log(`   reasoning: ${hypothesis.prediction.reasoning}`)

    const native = candidate.input === zeroAddress
    const need = native ? 0n : amountIn
    if (!native && await balanceOf(candidate.input, prober) < need) {
      if (!live) await dealOnFork(candidate.input, need)
      else if (candidate.input === weth) await mined(await wallet.writeContract({ address: weth, abi: wethAbi, functionName: 'deposit', value: need }))
      if (await balanceOf(candidate.input, prober) < need) {
        console.log(`   skipped: the prober holds too little ${symbol(candidate.input)}`)
        continue
      }
    }
    if (!native) {
      const allowance = await reader.readContract({ address: candidate.input, abi: erc20Abi, functionName: 'allowance', args: [prober, verifier] })
      if (allowance < amountIn) await mined(await wallet.writeContract({ address: candidate.input, abi: erc20Abi, functionName: 'approve', args: [verifier, amountIn] }))
    }

    const common = {
      time: new Date().toISOString(), mode, run, rpcHost: rpc.host, verifier, prober, poolId: candidate.pool.poolId, hook: key.hooks, key, pair,
      zeroForOne, amountIn: amountIn.toString(), usd, rank: { score: candidate.score, reasons: candidate.reasons }, sizing: sized.why,
      ...(used.length ? { forkStandIns: used } : {}), hypothesis,
    } as const
    const call = { address: verifier, abi: verifierAbi, functionName: 'probe', args: [key, zeroForOne, amountIn, '0x'], value: native ? amountIn : 0n, gas: probeGas } as const
    perHookCount.set(key.hooks, (perHookCount.get(key.hooks) ?? 0) + 1)
    done++

    // A free eth_call first: a probe that would revert is recorded without spending anything.
    const refusal = await rpc<Hex>('eth_call', [{
      from: prober, to: verifier, data: encodeFunctionData(call), value: toHex(call.value), gas: toHex(probeGas),
    }, 'latest']).then(() => null, (error: unknown) => {
      if (!(error instanceof RpcError) || !/revert/i.test(error.message)) throw error
      return probeRevert(error.data, error.message)
    })
    if (refusal !== null) {
      const note = `The probe of pool ${short(candidate.pool.poolId)} (${pair}, ${formatUnits(amountIn, await decimalsOf(candidate.input))} ${symbol(candidate.input)}) could not run: simulated first by eth_call, the probe transaction reverts (${refusal}). Nothing was spent and no verdict was recorded. The pre-screen for this pool reads: ${candidate.screen.notes}.`
      const record: ProbeRecord = { ...common, outcome: 'refused', reason: refusal, note }
      await appendFile(probesPath, JSON.stringify(record) + '\n')
      console.log(`   refused before sending: ${refusal}`)
      console.log(`   note: ${note}`)
      continue
    }

    // Anvil suggests a 1 gwei tip, about a thousand times Base's; a dry run pays the tip Base itself suggests so its gas cost is a usable estimate.
    const fees = live ? {} : await (async () => {
      const tip = BigInt(await (await baseRpc())<Hex>('eth_maxPriorityFeePerGas', []))
      const { baseFeePerGas } = await reader.getBlock()
      return { maxPriorityFeePerGas: tip, maxFeePerGas: (baseFeePerGas ?? 0n) * 2n + tip }
    })()
    const txHash = await wallet.writeContract({ ...call, ...fees })
    const receipt = await mined(txHash)
    if (receipt.status !== 'success') throw new Error(`Probe transaction ${txHash} reverted after a clean simulation`)
    const probed = receipt.logs.filter(log => log.address.toLowerCase() === verifier.toLowerCase()).flatMap(log => {
      try {
        return [decodeEventLog({ abi: verifierAbi, eventName: 'Probed', data: log.data, topics: log.topics })]
      } catch {
        return []
      }
    })[0]
    if (!probed) throw new Error(`No Probed event in ${txHash}`)
    const probeId = probed.args.probeId
    const at = { blockNumber: receipt.blockNumber }
    const verdict = await reader.readContract({ address: verifier, abi: verifierAbi, functionName: 'latest', args: [key.hooks], ...at })
    if (verdict.probeId !== probeId) throw new Error(`latest(${key.hooks}) is probe ${verdict.probeId}, expected ${probeId}`)
    const [failures, delivered, path] = await Promise.all([
      reader.readContract({ address: verifier, abi: verifierAbi, functionName: 'pathFailures', args: [probeId], ...at }),
      reader.readContract({ address: verifier, abi: verifierAbi, functionName: 'deliveredOut', args: [probeId], ...at }),
      reader.readContract({ address: verifier, abi: verifierAbi, functionName: 'realPath', args: [probeId], ...at }),
    ])
    if (path > 1) throw new Error(`Unknown realPath ${path} for probe ${probeId}`)
    const replayed = await coreSim(rpc, lens, key, zeroForOne, amountIn, Number(receipt.blockNumber) - 1)
    const exact = gapBps(verdict.coreOut, verdict.actualOut) ?? 0
    const gasUsd = Number(receipt.gasUsed * receipt.effectiveGasPrice) / 1e18 * price
    const flagList = bits(verdict.flags, flagNames)
    const record: ProbeRecord & { outcome: 'verdict' } = {
      ...common, outcome: 'verdict', txHash, gasUsed: receipt.gasUsed.toString(), gasUsd,
      verdict: {
        blockNumber: Number(verdict.blockNumber), probeId, quoterOut: verdict.quoterOut.toString(), routerOut: verdict.routerOut.toString(),
        freshOut: verdict.freshOut.toString(), actualOut: verdict.actualOut.toString(), coreOut: verdict.coreOut.toString(),
        takeVsCore: verdict.takeVsCore.toString(), takeBps: verdict.takeBps, flags: verdict.flags,
      },
      takeBpsExact: exact, flags: flagList, refusedPaths: bits(failures, failureNames),
      pathFailures: failures, deliveredOut: delivered.toString(), realPath: path === 0 ? 'fresh proxy' : 'UniversalRouter',
      replay: {
        block: Number(receipt.blockNumber) - 1, coreOut: replayed.ok ? replayed.out : null,
        matches: replayed.ok && BigInt(replayed.out) === verdict.coreOut,
      },
      comparison: compare(hypothesis.prediction, exact, flagList.includes('SENDER_DISCRIMINATION')),
      note: '',
    }
    record.note = describe(record, { in: symbol(candidate.input), out: symbol(candidate.output) },
      { in: await decimalsOf(candidate.input), out: await decimalsOf(candidate.output) })
    if (used.length) record.note += ` Fork rehearsal only: ${used.map(entry => symbol(entry.token)).join(' and ')} is a Base-native token that the local fork cannot execute, so a plain ERC-20 with the same balances stood in for it.`
    await appendFile(probesPath, JSON.stringify(record) + '\n')
    spent += (usd ?? 0) + gasUsd

    console.log(`   tx ${txHash} in block ${receipt.blockNumber}, gas ${receipt.gasUsed} ($${gasUsd.toFixed(4)} of L2 execution gas)`)
    console.log(`   verdict #${probeId}: quoter ${verdict.quoterOut}, router ${verdict.routerOut}, fresh ${verdict.freshOut}, actual ${verdict.actualOut}, core ${verdict.coreOut}`)
    console.log(`   take ${verdict.takeVsCore} units = ${exact} bps (on-chain takeBps ${verdict.takeBps}); flags ${flagList.join(', ') || 'none'}`)
    console.log(`   realPath ${path} (${record.realPath}); deliveredOut ${delivered}${delivered === verdict.actualOut ? ' (all of actualOut reached the prober)' : ` (actualOut ${verdict.actualOut})`}; pathFailures ${failures} (${record.refusedPaths.join(', ') || 'no path refused'})`)
    console.log(`   replay: CoreSim by eth_call at block ${record.replay.block} returns ${record.replay.coreOut} (${record.replay.matches ? 'matches the verdict' : 'DIFFERS from the verdict'})`)
    console.log(`   hypothesis ${record.comparison.result}: take predicted ${record.comparison.take.predictedBps} bps vs measured ${exact} bps (tolerance ${record.comparison.take.withinBps.toFixed(2)}); senders predicted ${record.comparison.senders.predicted ? 'different' : 'alike'}, measured ${record.comparison.senders.measured ? 'different' : 'alike'}`)
    console.log(`   note: ${record.note}`)
  }

  const feed = await writeFeed()
  console.log(`\n${done} probe${done === 1 ? '' : 's'} attempted; ${usdText(spent)} spent of ${usdText(budgetUsd)}. Appended to data/probes.jsonl; web feed rewritten (${feed.pools} pools, ${feed.bytes} bytes).`)
}

await main().catch((error: Error) => {
  console.error(error.message)
  process.exit(1)
})
