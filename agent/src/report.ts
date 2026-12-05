import { join } from 'node:path'
import type { Address } from 'viem'
import { quoter, router, routedFlow, settlerDeployer, type HookedPool, type ScanSummary } from './base.js'
import { data, readJson, writeAtomic } from './data.js'
import { lensAddress } from './coresim.js'
import type { DirectionResult, PathResult, PoolPrescreen, PrescreenFile } from './prescreen.js'

const pools = await readJson<HookedPool[]>(join(data, 'hooked-pools.json'))
const scan = await readJson<ScanSummary>(join(data, 'scan-summary.json'))
let screen: PrescreenFile | undefined
try {
  screen = await readJson<PrescreenFile>(join(data, 'prescreen.json'))
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

const number = (value: number) => value.toLocaleString('en-US')
const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-6)}`
const symbol = (token: Address) => screen?.symbols[token] ?? short(token)
const usd = (value: number | null) => value === null ? '—' : '$' + number(Math.round(value))
const percent = (part: number, whole: number) => whole ? `${(100 * part / whole).toFixed(1)}%` : '0%'
const routed = pools.filter(pool => routedFlow(pool) > 0)
const totalHooked = scan.routerSwaps + scan.settlerSwaps + scan.otherSwaps

const byHook = new Map<Address, { pools: number; router: number; settler: number; other: number }>()
for (const pool of pools) {
  const row = byHook.get(pool.key.hooks) ?? { pools: 0, router: 0, settler: 0, other: 0 }
  row.pools++
  row.router += pool.routerSwaps30d
  row.settler += pool.settlerSwaps30d
  row.other += pool.otherSenders30d
  byHook.set(pool.key.hooks, row)
}
const hooks = [...byHook].sort((a, b) => b[1].router + b[1].settler - a[1].router - a[1].settler).slice(0, 20)

// The pre-screen may cover more pools than the report details; the tables and reproduction commands cover the first 40.
const top = screen?.pools.slice(0, 40) ?? []
const flaggedPools = top.filter(pool => pool.senderDependent)
const refusalOnly = flaggedPools.length > 0 && flaggedPools.every(pool => !pool.amountsDiffer)
const families = new Map<string, number>()
for (const pool of flaggedPools) families.set(pool.hookCodeHash, (families.get(pool.hookCodeHash) ?? 0) + 1)
const completing = (result: DirectionResult) => result.paths.filter(path => path.gapBps !== null)
// The largest gap any completing sender path shows in either direction; null when no path completed against a non-zero re-run.
function poolGap(pool: PoolPrescreen): number | null {
  const gaps = pool.directions.flatMap(result => completing(result).map(path => path.gapBps!))
  return gaps.length ? gaps.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a) : null
}
const routerOnly = (result: DirectionResult) => {
  const ok = result.paths.filter(path => path.result.ok)
  return ok.length > 0 && ok.every(path => path.sender === router) && result.paths.some(path => path.sender !== router)
}
const bps = (gap: number) => `${gap.toFixed(2)} bps`

function coreAnswer() {
  const only = top.flatMap(pool => pool.directions.filter(routerOnly).map(result => ({ pool, result })))
  const gaps = only.flatMap(({ result }) => completing(result).map(path => path.gapBps!))
  const taking = top.filter(pool => Math.abs(poolGap(pool) ?? 0) > 1)
  const routerLine = !only.length ? 'No pool in this run accepted only UniversalRouter.'
    : gaps.every(gap => gap === 0) ? `No. In all ${only.length} directions that only UniversalRouter can swap (${new Set(only.map(row => row.pool.poolId)).size} pools), the router path returned exactly the hookless output, to the last token unit.`
      : `In ${gaps.filter(gap => gap > 0).length} of ${only.length} router-only directions the router path returned less than the hookless output, by ${bps(Math.min(...gaps))} to ${bps(Math.max(...gaps))}.`
  return `3. **Do the router-only pools return less than an exact hookless re-run?** ${routerLine} Across the top ${top.length} pools, ${taking.length} return more than 1 bp less than the hookless re-run to every sender alike${taking.length ? ` (${bps(Math.min(...taking.map(pool => poolGap(pool)!)))} to ${bps(Math.max(...taking.map(pool => poolGap(pool)!)))})` : ''}. See "Hookless re-run".`
}

const ANSWERS = [
  `1. **Which hooked pools receive routed swaps, and how much?** Over ${scan.windowDays} days, ${number(scan.routedPools)} hooked pools (of ${number(scan.hookedPools)} with any swap) received swaps sent by UniversalRouter or a 0x Settler: ${number(scan.routerSwaps)} from UniversalRouter and ${number(scan.settlerSwaps)} from Settlers, out of ${number(totalHooked)} swaps into hooked pools. The top 40 are listed below and the top ${number(scan.hookedPoolsListed)} are in \`hooked-pools.json\`.`,
  !screen ? '2. **Does any give a different output depending on the sender?** Not measured yet.'
    : !flaggedPools.length ? `2. **Does any give a different output depending on the sender?** No. In the top ${top.length} pools, at block ${screen.block}, every sender path and V4Quoter got the same result.`
      : `2. **Does any give a different output depending on the sender?** ${refusalOnly ? 'Not a different amount, but a different outcome.' : 'Yes.'} At block ${screen.block}, ${flaggedPools.length} of the top ${top.length} pools treated senders differently. ${refusalOnly ? `In all ${flaggedPools.length}, the difference is a refusal: the swap completes for some senders and the hook reverts for the others. In no pool did two senders that both completed the swap receive different amounts.` : `${flaggedPools.filter(pool => pool.amountsDiffer).length} of them gave different amounts to senders that both completed the swap.`} The ${flaggedPools.length} pools use ${new Set(flaggedPools.map(pool => pool.key.hooks)).size} hook addresses with ${families.size} distinct runtime bytecode${families.size === 1 ? '' : 's'}. The other ${top.length - flaggedPools.length} pools gave every sender the same result.`,
  ...(screen ? [coreAnswer()] : []),
].join('\n')

const lines = [
  '# Hookproof spike: hooked v4 pools on Base and sender pre-screen',
  '',
  'Generated by `pnpm scan`, `pnpm contracts`, `pnpm prescreen` and `pnpm report` in `agent/`. Every number comes from Base mainnet through read-only RPC calls (`eth_getLogs` and `eth_call`). No transaction was sent.',
  '',
  '## Answers',
  '',
  ANSWERS,
  '',
  '## Scan window',
  '',
  `- ${scan.windowDays} days of PoolManager \`Swap\` logs: blocks ${scan.fromBlock} to ${scan.toBlock} (${scan.fromTime} to ${scan.toTime}), read from \`${scan.rpcHost}\`.`,
  `- ${number(scan.swapLogs)} Swap logs across ${number(scan.poolsWithSwaps)} pools.`,
  `- Pool keys: ${number(scan.keysFromInitializeLogs)} from \`Initialize\` logs since block ${scan.initializeFromBlock}, ${number(scan.keysFromPositionManager)} from \`PositionManager.poolKeys\`${scan.keysFromReceipts ? `, ${number(scan.keysFromReceipts)} recovered from swap receipts` : ''}. Each key was checked against its pool id.`,
  `- **Coverage gap:** ${number(scan.unresolvedPools)} pools with swaps have no recovered key (${number(scan.unresolvedSwaps)} swaps, ${percent(scan.unresolvedSwaps, scan.swapLogs)} of all swaps; ${number(scan.unresolvedRoutedSwaps)} of them sent by UniversalRouter or a Settler). The public node serves logs only from block ${scan.initializeFromBlock}, and these pools were initialized earlier without a PositionManager position. Whether they have a hook is unknown, so they are in no count below. An archive RPC closes the gap.`,
  `- ${number(scan.hooklessPools)} hookless pools had ${number(scan.hooklessSwaps)} swaps. ${number(scan.hookedPools)} hooked pools across ${number(scan.hooks)} hook addresses had ${number(totalHooked)} swaps.`,
  '',
  '## Who sends swaps into hooked pools',
  '',
  '| Sender class | Swaps | Share of hooked-pool swaps |',
  '| --- | ---: | ---: |',
  `| UniversalRouter \`${router}\` | ${number(scan.routerSwaps)} | ${percent(scan.routerSwaps, totalHooked)} |`,
  `| 0x Settler (all discovered addresses) | ${number(scan.settlerSwaps)} | ${percent(scan.settlerSwaps, totalHooked)} |`,
  `| Other senders | ${number(scan.otherSwaps)} | ${percent(scan.otherSwaps, totalHooked)} |`,
  '',
  `${number(scan.routedPools)} hooked pools received at least one UniversalRouter or Settler swap. \`hooked-pools.json\` lists ${number(scan.hookedPoolsListed)} of the ${number(scan.hookedPools)} hooked pools, sorted by router plus Settler swaps.`,
  '',
  '### How the 0x Settler addresses were found',
  '',
  `A \`Swap.sender\` is counted as a 0x Settler on one of three kinds of evidence, shown per address below: (1) the 0x Deployer \`${settlerDeployer}\` returns it from \`ownerOf(feature)\` (current) or \`prev(feature)\` (previous) for features 2 to 5; (2) the Deployer emitted a \`Deployed\` log for it since block ${scan.initializeFromBlock}; (3) for the 150 busiest senders only, its bytecode dispatches the selector of \`Settler.execute\` or \`Settler.executeMetaTxn\`, which catches Settlers rotated out before the node's log horizon. No explorer label was used.`,
  '',
  '| Settler | Evidence | Swaps into hooked pools | Swaps into all pools with swaps |',
  '| --- | --- | ---: | ---: |',
  ...scan.settlers.map(settler => `| \`${settler.address}\` | ${settler.source} | ${number(settler.hookedSwaps)} | ${number(settler.allSwaps)} |`),
  '',
  '### Largest senders into hooked pools',
  '',
  '| Sender | Label | Swaps |',
  '| --- | --- | ---: |',
  ...scan.topHookedSenders.map(sender => `| \`${sender.address}\` | ${sender.label} | ${number(sender.swaps)} |`),
  '',
  'Senders labelled "other" were not identified. They are the contracts that called `PoolManager.swap`, for example other aggregators, launchpad routers and bots.',
  '',
  '## Hooks with the most routed flow',
  '',
  '| Hook | Pools listed | UniversalRouter | 0x Settler | Other |',
  '| --- | ---: | ---: | ---: | ---: |',
  ...hooks.map(([hook, row]) => `| \`${hook}\` | ${number(row.pools)} | ${number(row.router)} | ${number(row.settler)} | ${number(row.other)} |`),
  '',
  '## Top pools by routed flow',
  '',
  `USD is the absolute USDC leg, or the ETH/WETH leg at one spot price of $${number(Math.round(scan.ethUsd))} per ETH taken from the hookless ETH/USDC 0.05% pool at scan time. It is an order-of-magnitude figure. Pools with neither leg show "—".`,
  '',
  '| # | Pool id | Pair | Hook | Fee | Permissions | UniversalRouter | 0x Settler | Other | Approx. USD |',
  '| ---: | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |',
  ...routed.slice(0, 40).map((pool, index) => `| ${index + 1} | \`${pool.poolId}\` | ${symbol(pool.key.currency0)} / ${symbol(pool.key.currency1)} | \`${pool.key.hooks}\` | ${pool.key.fee === 0x800000 ? 'dynamic' : pool.key.fee} | ${pool.hookPermissions.join(', ')} | ${number(pool.routerSwaps30d)} | ${number(pool.settlerSwaps30d)} | ${number(pool.otherSenders30d)} | ${usd(pool.volumeUsd30d)} |`),
  '',
  '## Sender pre-screen',
  '',
]

function coreSection(screen: PrescreenFile) {
  const pair = (pool: PoolPrescreen, result: DirectionResult) =>
    `${symbol(result.zeroForOne ? pool.key.currency0 : pool.key.currency1)} → ${symbol(result.zeroForOne ? pool.key.currency1 : pool.key.currency0)}`
  const fee = (result: DirectionResult) => result.core.ok ? `${result.core.lpFee / 100} bps` : '—'
  const index = new Map(screen.pools.map((pool, at) => [pool.poolId, at + 1]))
  const buckets: [string, (gap: number | null) => boolean][] = [
    ['exactly equal (0 bps)', gap => gap === 0],
    ['above 0, up to 1 bp', gap => gap !== null && gap > 0 && gap <= 1],
    ['1 to 50 bps', gap => gap !== null && gap > 1 && gap <= 50],
    ['50 to 150 bps', gap => gap !== null && gap > 50 && gap <= 150],
    ['150 to 350 bps', gap => gap !== null && gap > 150 && gap <= 350],
    ['above 350 bps', gap => gap !== null && gap > 350],
    ['path returned more than the re-run', gap => gap !== null && gap < 0],
    ['no comparison: no sender path completed, or the re-run returned zero', gap => gap === null],
  ]
  const distribution = (pools: PoolPrescreen[]) => [
    '| Largest gap to the hookless re-run | Pools |',
    '| --- | ---: |',
    ...buckets.map(([name, test]) => `| ${name} | ${pools.filter(pool => test(poolGap(pool))).length} |`),
  ]
  const gapRows = (pools: PoolPrescreen[]) => pools.flatMap(pool => pool.directions.flatMap(result => {
    const paths = completing(result)
    if (!paths.length || !result.core.ok) return []
    const gaps = [...new Set(paths.map(path => path.gapBps!))]
    if (gaps.every(gap => gap === 0)) return []
    return [`| ${index.get(pool.poolId)} | \`${short(pool.poolId)}\` | \`${pool.key.hooks}\` | ${pair(pool, result)} | ${result.amountIn} | ${result.core.out} | ${paths[0].result.ok ? paths[0].result.out : ''} | ${gaps.map(bps).join(', ')} | ${fee(result)} | ${paths.length === result.paths.length ? 'all' : paths.map(path => path.path).join(', ')} |`]
  }))
  const gapHeader = [
    '| # | Pool id | Hook | Dir | Amount in | Hookless out | Path out | Gap | LP fee in the re-run | Paths that completed |',
    '| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ]
  const only = top.flatMap(pool => pool.directions.filter(routerOnly).map(result => ({ pool, result })))
  const refused = top.flatMap(pool => pool.directions
    .filter(result => result.core.ok && BigInt(result.core.out) > 0n && result.paths.every(path => !path.result.ok))
    .map(result => ({ pool, result })))
  const example = only[0] ?? { pool: top[0], result: top[0].directions[0] }

  lines.push(
    '## Hookless re-run (CoreSim) against the sender paths',
    '',
    `Every pre-screen direction also ran \`CoreSimLens.simulate\` at the same block (${screen.block}): v4-core's swap loop over the pool's stored state, with no hook call. The lens is not deployed; its runtime bytecode (hash \`${screen.lensCodeHash}\`, built from \`contracts/src/CoreSimLens.sol\`) is placed at \`${lensAddress}\` by an \`eth_call\` state override. For each sender path that completed, gap = (hookless out − path out) × 10,000 / hookless out, in basis points. A positive gap means the path returned less than the hookless re-run. Both sides are pool-level swap deltas on identical state, so LP fee and price impact are the same on both and cancel out.`,
    '',
    '### Router-only pools',
    '',
  )
  if (!only.length) {
    lines.push('No direction in this run completed for UniversalRouter alone.', '')
  } else {
    const gaps = only.flatMap(({ result }) => completing(result).map(path => path.gapBps!))
    lines.push(
      gaps.every(gap => gap === 0)
        ? `**The UniversalRouter path returns exactly the hookless output in all ${only.length} router-only directions: gap 0, equal to the last token unit.** These hooks decide who may swap; in this measurement they take nothing from a swap they allow. In the opposite direction of each pool every sender path reverted, UniversalRouter included, so there is no output to compare.`
        : `In ${gaps.filter(gap => gap > 0).length} of ${only.length} router-only directions the UniversalRouter path returned less than the hookless re-run (${bps(Math.min(...gaps))} to ${bps(Math.max(...gaps))}).`,
      '',
      '| # | Pool id | Hook | Dir | Amount in | Hookless out | UniversalRouter out | Gap |',
      '| ---: | --- | --- | --- | ---: | ---: | ---: | ---: |',
      ...only.map(({ pool, result }) => {
        const path = result.paths[0]
        return `| ${index.get(pool.poolId)} | \`${short(pool.poolId)}\` | \`${pool.key.hooks}\` | ${pair(pool, result)} | ${result.amountIn} | ${result.core.ok ? result.core.out : 'revert'} | ${path.result.ok ? path.result.out : 'revert'} | ${path.gapBps === null ? '—' : bps(path.gapBps)} |`
      }),
      '',
    )
  }
  lines.push(
    `### Distribution across the top ${top.length} pools`,
    '',
    'One row per pool, using the largest gap that any completing sender path showed in either direction. Within a direction every completing path showed the same gap unless the table below says otherwise.',
    '',
    ...distribution(top),
    '',
    'Directions with a non-zero gap:',
    '',
    ...gapHeader,
    ...gapRows(top),
    '',
  )
  if (refused.length) {
    lines.push(
      `In ${refused.length} directions the hookless re-run returns an output but every sender path reverted, so on that state no sender tested could swap in that direction:`,
      '',
      '| # | Pool id | Hook | Dir | Amount in | Hookless out | Revert |',
      '| ---: | --- | --- | --- | ---: | ---: | --- |',
      ...refused.map(({ pool, result }) => `| ${index.get(pool.poolId)} | \`${short(pool.poolId)}\` | \`${pool.key.hooks}\` | ${pair(pool, result)} | ${result.amountIn} | ${result.core.ok ? result.core.out : ''} | ${[...new Set(result.paths.flatMap(path => path.result.ok ? [] : [path.result.reason]))].join(' / ')} |`),
      '',
    )
  }
  if (screen.pools.length > top.length) {
    const rest = screen.pools.slice(top.length)
    lines.push(
      `### All ${screen.pools.length} pre-screened pools`,
      '',
      `The same pre-screen ran on the top ${screen.pools.length} pools by routed flow. ${screen.pools.filter(pool => pool.senderDependent).length} of them gave an outcome that depends on the sender (${screen.pools.filter(pool => pool.amountsDiffer).length} with different amounts for two senders that both completed).`,
      '',
      ...distribution(screen.pools),
      '',
      `Directions with a non-zero gap in pools ${top.length + 1} to ${screen.pools.length}:`,
      '',
      ...gapHeader,
      ...gapRows(rest),
      '',
    )
  }
  lines.push(
    '### Reproduce the hookless re-run with cast',
    '',
    `Build the lens first (\`pnpm contracts\` in \`agent/\`, or \`forge build\` in \`contracts/\` and read \`contracts/out\`). The call returns \`(amount0, amount1, sqrtPriceX96After, tickAfter, ticksCrossed, lpFee, protocolFee)\` with the swapper's signs: negative is paid in, positive is received. Example: pool \`${example.pool.poolId}\`, ${pair(example.pool, example.result)}, expected output ${example.result.core.ok ? example.result.core.out : 'a revert'}.`,
    '',
    '```sh',
    'RPC="${BASE_RPC_URL:-https://base-rpc.publicnode.com}"',
    'LENS=$(jq -r .deployedBytecode.object agent/data/cache/forge-out/CoreSimLens.sol/CoreSimLens.json)',
    `cast call --block ${screen.block} --override-code ${lensAddress}:$LENS --rpc-url "$RPC" ${lensAddress} 'simulate((address,address,uint24,int24,address),bool,int256,uint160)(int256,int256,uint160,int24,uint32,uint24,uint24)' -- "${keyTuple(example.pool.key)}" ${example.result.zeroForOne} -${example.result.amountIn} ${example.result.zeroForOne ? minSqrtPrice : maxSqrtPrice}`,
    '```',
    '',
  )
}

const minSqrtPrice = 4295128740n
const maxSqrtPrice = 1461446703485210103287273052203988822378723970341n
const keyTuple = (key: HookedPool['key']) => `(${key.currency0},${key.currency1},${key.fee},${key.tickSpacing},${key.hooks})`
const shellSetup = [
  'RPC="${BASE_RPC_URL:-https://base-rpc.publicnode.com}"',
  'CODE=$(jq -r .deployedBytecode.object agent/probe-helper/out/SwapProbe.sol/SwapProbe.json)',
  `PROBE='probe((address,address,uint24,int24,address),(bool,int256,uint160),bytes)'`,
  `QUOTE='quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes))(uint256,uint256)'`,
]

function castProbe(key: HookedPool['key'], result: DirectionResult, path: PathResult, block: number) {
  const limit = result.zeroForOne ? minSqrtPrice : maxSqrtPrice
  return `cast call ${path.sender} "$PROBE" "${keyTuple(key)}" "(${result.zeroForOne},-${result.amountIn},${limit})" 0x --from ${path.from} --block ${block} --override-code ${path.sender}:$CODE --rpc-url "$RPC"`
}

function castQuote(key: HookedPool['key'], result: DirectionResult, block: number) {
  return `cast call ${quoter} "$QUOTE" "(${keyTuple(key)},${result.zeroForOne},${result.amountIn},0x)" --block ${block} --rpc-url "$RPC"`
}

if (!screen) {
  lines.push('Not run yet. Run `pnpm prescreen`.', '')
} else {
  const directions = top.flatMap(pool => pool.directions)
  const count = (test: (result: DirectionResult) => boolean) => directions.filter(test).length
  const flagged = flaggedPools
  const pathsFlagged = top.filter(pool => pool.directions.some(result => result.pathsDiffer))
  const cell = (path: PathResult | undefined) => !path ? '—' : path.result.ok ? path.result.out : 'revert'
  lines.push(
    `Run at Base block ${screen.block} on the top ${top.length} hooked pools by routed flow, both directions, with exact-input swaps of about 0.001 ETH or 1 USDC (the reverse direction sells what the first direction bought). All calls are \`eth_call\` at that one block, so every path sees identical pool state.`,
    '',
    '- **V4Quoter**: `quoteExactInputSingle` on `' + quoter + '`.',
    '- **Sender paths**: `agent/probe-helper/src/SwapProbe.sol` calls `PoolManager.unlock`, swaps inside `unlockCallback` and reverts with the swap\'s `BalanceDelta` before any settlement. The call uses an `eth_call` state override that puts the helper\'s runtime code at the address under test, so the hook receives that address as `sender`:',
    `  - UniversalRouter \`${router}\`, with \`from\` \`${screen.origins[0]}\` and again with \`${screen.origins[1]}\`;`,
    ...screen.settlers.map((settler, index) => `  - 0x Settler ${index + 1} \`${settler}\`;`),
    `  - a fresh random address \`${screen.freshSender}\`, with both \`from\` values.`,
    `- Helper runtime code hash: \`${screen.helperCodeHash}\`.`,
    '',
    '### Result',
    '',
    `- Directions measured: ${directions.length}. Every sender path returned a delta in ${count(result => result.paths.every(path => path.result.ok))}; every sender path reverted in ${count(result => result.paths.every(path => !path.result.ok))}; V4Quoter reverted in ${count(result => !result.quoter.ok)}.`,
    `- Directions where the sender paths disagree with each other: **${count(result => result.pathsDiffer)}** (${pathsFlagged.length} pools).`,
    `- Directions where V4Quoter disagrees with the fresh-address path: **${count(result => result.quoterDiffers)}**.`,
    '',
    flagged.length
      ? `**${flagged.length} of ${top.length} pools gave an outcome that depends on the sender.** Details and reproduction commands follow the table.`
      : `**No sender-dependent pool exists in this sample.** In all ${top.length} pools and both directions, UniversalRouter, each 0x Settler, a fresh address, both \`from\` values and V4Quoter got exactly the same result, to the last unit.`,
    '',
    'Amounts are raw token units of the output currency. "revert" means that path reverted inside the swap.',
    '',
    `| # | Pool id | Dir | Amount in | V4Quoter | UniversalRouter | ${screen.settlers.map((_, index) => `Settler ${index + 1}`).join(' | ')} | Fresh | Origins agree | Flag |`,
    `| ---: | --- | --- | ---: | ---: | ---: | ${screen.settlers.map(() => '---:').join(' | ')} | ---: | --- | --- |`,
  )
  top.forEach((pool, index) => {
    for (const result of pool.directions) {
      const find = (name: string) => result.paths.find(path => path.path === name)
      const same = (a: string, b: string) => cell(find(a)) === cell(find(b))
      const originsAgree = same('UniversalRouter', 'UniversalRouter, second origin') && same('fresh address', 'fresh address, second origin')
      lines.push(`| ${index + 1} | \`${short(pool.poolId)}\` | ${symbol(result.zeroForOne ? pool.key.currency0 : pool.key.currency1)} → ${symbol(result.zeroForOne ? pool.key.currency1 : pool.key.currency0)} | ${result.amountIn} | ${result.quoter.ok ? result.quoter.out : 'revert'} | ${cell(find('UniversalRouter'))} | ${screen!.settlers.map((_, settler) => cell(find(`0x Settler ${settler + 1}`))).join(' | ')} | ${cell(find('fresh address'))} | ${originsAgree ? 'yes' : '**no**'} | ${result.pathsDiffer ? '**paths differ**' : ''}${result.quoterDiffers ? ' **quoter differs**' : ''} |`)
    }
  })
  lines.push('')

  lines.push(
    '### Reproduce with cast',
    '',
    `Run from the repo root after \`forge build --root agent/probe-helper\`. A probe call always reverts: with \`Measured(int128 amount0, int128 amount1)\` when the swap ran (the swapper's deltas, negative is paid in), or with the PoolManager's \`WrappedError(hook, hookFunction, reason, details)\` when the hook reverted. A public node keeps state for recent blocks only; if block ${screen.block} is no longer served, use an archive RPC or rerun \`pnpm prescreen\`.`,
    '',
    '```sh',
    ...shellSetup,
    '```',
    '',
  )

  if (flagged.length) {
    lines.push('### Sender-dependent pools', '')
    for (const pool of flagged) {
      lines.push(`#### Pool \`${pool.poolId}\``, '', `Hook \`${pool.key.hooks}\` (runtime code hash \`${pool.hookCodeHash}\`), ${symbol(pool.key.currency0)} / ${symbol(pool.key.currency1)}, fee ${pool.key.fee}, tick spacing ${pool.key.tickSpacing}. ${pool.notes}.`, '')
      for (const result of pool.directions.filter(result => result.pathsDiffer || result.quoterDiffers)) {
        const shown = result.paths.filter(path => !path.path.includes('second origin'))
        lines.push(
          `Direction ${symbol(result.zeroForOne ? pool.key.currency0 : pool.key.currency1)} → ${symbol(result.zeroForOne ? pool.key.currency1 : pool.key.currency0)} (${result.zeroForOne ? '0→1' : '1→0'}), amount in ${result.amountIn}:`,
          '',
          '| Path | Sender | From | Outcome |',
          '| --- | --- | --- | --- |',
          `| V4Quoter | \`${quoter}\` | \`${screen.origins[0]}\` | ${result.quoter.ok ? `out ${result.quoter.out}` : `revert: ${result.quoter.reason}`} |`,
          ...result.paths.map(path => `| ${path.path} | \`${path.sender}\` | \`${path.from}\` | ${path.result.ok ? `amount0 ${path.result.amount0}, amount1 ${path.result.amount1}` : `revert: ${path.result.reason}`} |`),
          '',
          '```sh',
          castQuote(pool.key, result, screen.block),
          ...shown.map(path => castProbe(pool.key, result, path, screen!.block)),
          '```',
          '',
        )
      }
    }
  }

  const sample = top.find(pool => !pool.senderDependent && pool.directions[0].paths.every(path => path.result.ok))
  if (sample) {
    const result = sample.directions[0]
    const routerPath = result.paths[0]
    const freshPath = result.paths[result.paths.length - 2]
    lines.push(
      '### A pool where every sender agrees',
      '',
      `Pool \`${sample.poolId}\`, hook \`${sample.key.hooks}\`, direction ${result.zeroForOne ? '0→1' : '1→0'}, amount in ${result.amountIn}. Expected: the quote is ${result.quoter.ok ? result.quoter.out : 'a revert'}, and both probes revert with \`Measured(${routerPath.result.ok ? `${routerPath.result.amount0}, ${routerPath.result.amount1}` : ''})\`.`,
      '',
      '```sh',
      castQuote(sample.key, result, screen.block),
      castProbe(sample.key, result, routerPath, screen.block),
      castProbe(sample.key, result, freshPath, screen.block),
      '```',
      '',
    )
  }
}

if (screen) coreSection(screen)

lines.push(
  '## Limits of this measurement',
  '',
  '- The pre-screen compares sender paths on one state at one block with small amounts. It does not detect behaviour keyed on amount size, gas price, block number, a signature in `hookData`, or allowlists that the test addresses are not on.',
  '- `from` was varied between two addresses that hold no tokens. A hook that reads `tx.origin` balances or history could still treat a real wallet differently.',
  '- The helper answers `msgSender()` with the caller, as routers do. Any other callback a hook makes into its sender reverts at the overridden address.',
  '- The hookless re-run compares pool-level swap deltas. It does not see value a hook moves outside the swap delta, such as a token transfer tax or a separate fee transfer, and it uses one small amount per direction.',
  '- A gap to the hookless re-run is a measurement of the difference, not of where it goes: it can be a fee the hook charges, a fee the hook sets on a dynamic-fee pool, or liquidity the hook supplies at a different price.',
  '',
)

await writeAtomic(join(data, 'spike-report.md'), lines.join('\n'))
console.log(`Wrote data/spike-report.md (${lines.length} lines) for blocks ${scan.fromBlock}–${scan.toBlock}`)
