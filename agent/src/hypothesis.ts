import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { Address } from 'viem'
import { cache, writeJson } from './data.js'

export const model = 'claude-sonnet-5-5'

const Prediction = z.object({
  swapPermissions: z.array(z.string()).describe('Hook callbacks that run on a swap and change its outcome, e.g. beforeSwap, afterSwapReturnDelta'),
  treatsSendersDifferently: z.boolean().describe('True if the result of a swap depends on who calls PoolManager.swap or who the router reports as the user'),
  senderRule: z.string().describe('One sentence on how senders are told apart, or "none"'),
  expectedTakeBps: z.number().describe('Expected shortfall of the swap output against a hookless swap on the same pool state, in basis points; 0 if the hook takes nothing'),
  takeMechanism: z.string().describe('One sentence on where the shortfall comes from, or "none"'),
  confidence: z.enum(['low', 'medium', 'high']),
  reasoning: z.string().describe('Two or three sentences citing the functions or numbers the prediction rests on'),
})

export type Prediction = z.infer<typeof Prediction>

export type Hypothesis = {
  // 'llm': the model read the source. 'baseline': no model was asked; the pre-screen numbers are carried forward.
  from: 'llm' | 'baseline'
  model: string | null
  skipped: string | null
  source: { origin: string; files: number; chars: number; truncated: boolean; implementation: Address | null } | null
  prediction: Prediction
}

export type Evidence = {
  hook: Address
  permissions: string[]
  fee: number
  // Largest gap any completing sender path showed against the hookless re-run, either direction.
  prescreenGapBps: number | null
  senderDependent: boolean
  notes: string
}

type Sources = { origin: string; files: Record<string, string> }

const get = (url: string, headers: Record<string, string> = {}) =>
  fetch(url, { headers, signal: AbortSignal.timeout(30_000) })

async function sourcify(address: Address): Promise<Sources | null> {
  const v2 = await get(`https://sourcify.dev/server/v2/contract/8453/${address}?fields=sources`)
  if (v2.ok) {
    const body = await v2.json() as { sources?: Record<string, { content: string }> }
    if (body.sources) return { origin: 'sourcify', files: Object.fromEntries(Object.entries(body.sources).map(([path, file]) => [path, file.content])) }
  }
  const legacy = await get(`https://sourcify.dev/server/files/any/8453/${address}`)
  if (!legacy.ok) return null
  const body = await legacy.json() as { files?: { name: string; content: string }[] }
  const files = (body.files ?? []).filter(file => file.name.endsWith('.sol'))
  return files.length ? { origin: 'sourcify', files: Object.fromEntries(files.map(file => [file.name, file.content])) } : null
}

const entities: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" }

// Basescan prints each verified source file in its own <pre class="js-sourcecopyarea editor"> block.
async function basescan(address: Address): Promise<Sources | null> {
  const page = await get(`https://basescan.org/address/${address}`, { 'user-agent': 'Mozilla/5.0 hookproof-agent' })
  if (!page.ok) return null
  const html = await page.text()
  const blocks = [...html.matchAll(/<pre class=['"]js-sourcecopyarea editor['"][^>]*>([\s\S]*?)<\/pre>/g)]
  if (!blocks.length) return null
  const files = Object.fromEntries(blocks.map((block, index) =>
    [`file-${index + 1}.sol`, block[1].replace(/&(?:lt|gt|amp|quot|#39);/g, entity => entities[entity])]))
  return { origin: 'basescan', files }
}

// Cached on disk: verified source does not change, and the lookup is rate limited.
export async function verifiedSource(address: Address): Promise<Sources | null> {
  const path = join(cache, `source-${address}.json`)
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Sources | null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const found = await sourcify(address).catch(() => null) ?? await basescan(address).catch(() => null)
  await writeJson(path, found)
  return found
}

const sourceBudget = 240_000
const library = /(^|\/)(lib|node_modules|@openzeppelin|openzeppelin-contracts|forge-std|v4-core|v4-periphery|solmate|solady)\//

// The hook's own files first and whole; dependencies fill what is left of the budget.
function packSource(files: Record<string, string>) {
  const ordered = Object.entries(files).sort(([a], [b]) => Number(library.test(a)) - Number(library.test(b)))
  const parts: string[] = []
  let chars = 0
  let included = 0
  for (const [path, content] of ordered) {
    if (chars + content.length > sourceBudget) continue
    parts.push(`// ===== ${path} =====\n${content}`)
    chars += content.length
    included++
  }
  return { text: parts.join('\n\n'), files: included, chars, truncated: included < ordered.length }
}

export function baseline(evidence: Evidence, skipped: string): Hypothesis {
  return {
    from: 'baseline', model: null, skipped, source: null,
    prediction: {
      swapPermissions: evidence.permissions.filter(permission => /swap/i.test(permission)),
      treatsSendersDifferently: evidence.senderDependent,
      senderRule: evidence.senderDependent ? 'the pre-screen saw some sender paths refused' : 'none',
      expectedTakeBps: Math.max(0, evidence.prescreenGapBps ?? 0),
      takeMechanism: 'not analysed: this is the gap the free pre-screen measured',
      confidence: 'low',
      reasoning: 'No model read the source. The prediction repeats the pre-screen: the same sender treatment and the same gap to the hookless re-run.',
    },
  }
}

const system = `You analyse Uniswap v4 hook contracts for Hookproof, a tool that measures what public hooks do to swaps.
You are given a hook's verified Solidity source (or told there is none), its permission bits, and a free read-only measurement of small swaps taken moments ago.
Predict what a small exact-input swap through this hook will show when it is executed for real and compared with a hookless re-run of the same pool state.
Predict from the code first and use the measurement as a check. Be specific about mechanism: a fee the hook charges through a return delta, a fee it sets on a dynamic-fee pool, a sender or user allowlist, or nothing.
The numbers are measurements, not accusations. Describe behaviour; do not judge intent.`

export async function hypothesise(evidence: Evidence, implementation: Address | null): Promise<Hypothesis> {
  if (!process.env.ANTHROPIC_API_KEY) return baseline(evidence, 'ANTHROPIC_API_KEY is not set')
  const own = await verifiedSource(evidence.hook)
  const proxied = implementation ? await verifiedSource(implementation) : null
  const files = { ...own?.files, ...Object.fromEntries(Object.entries(proxied?.files ?? {}).map(([path, content]) => [`implementation/${path}`, content])) }
  const packed = packSource(files)
  const source = own || proxied
    ? { origin: (own ?? proxied)!.origin, files: packed.files, chars: packed.chars, truncated: packed.truncated, implementation }
    : null

  const prompt = [
    `Hook: ${evidence.hook}${implementation ? ` (an ERC-1967 proxy; implementation ${implementation})` : ''}`,
    `Permission bits: ${evidence.permissions.join(', ') || 'none'}`,
    `Pool LP fee field: ${evidence.fee === 0x800000 ? 'dynamic (set by the hook)' : `${evidence.fee / 100} bps`}`,
    `Pre-screen, read-only, small swaps on one block: ${evidence.notes}`,
    `Largest gap between a completing sender path and the hookless re-run: ${evidence.prescreenGapBps === null ? 'not measurable' : `${evidence.prescreenGapBps} bps`}`,
    `Outcome depended on the sender in the pre-screen: ${evidence.senderDependent ? 'yes' : 'no'}`,
    '',
    source
      ? `Verified source from ${source.origin}${packed.truncated ? ` (${Object.keys(files).length - packed.files} dependency files left out for length)` : ''}:\n\n${packed.text}`
      : 'No verified source was found on Sourcify or Basescan. Predict from the permission bits and the measurement, and say so.',
  ].join('\n')

  const client = new Anthropic()
  try {
    const response = await client.messages.parse({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: prompt }],
      output_config: { effort: 'medium', format: zodOutputFormat(Prediction) },
    })
    if (response.stop_reason === 'refusal') return baseline(evidence, 'the model declined the request')
    if (!response.parsed_output) return baseline(evidence, `the model returned no parsable prediction (stop reason ${response.stop_reason})`)
    return { from: 'llm', model: response.model, skipped: null, source, prediction: response.parsed_output }
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return baseline(evidence, 'the Anthropic API rejected the key')
    if (error instanceof Anthropic.RateLimitError) return baseline(evidence, 'the Anthropic API rate limit was hit')
    if (error instanceof Anthropic.APIError) return baseline(evidence, `Anthropic API error ${error.status ?? ''}: ${error.message.slice(0, 160)}`)
    throw error
  }
}

export type Comparison = {
  result: 'confirmed' | 'refuted' | 'partly confirmed'
  take: { predictedBps: number; measuredBps: number; withinBps: number; holds: boolean }
  senders: { predicted: boolean; measured: boolean; holds: boolean }
}

// A take prediction holds within 5 bps or a quarter of the predicted value, whichever is wider.
export function compare(prediction: Prediction, measuredTakeBps: number, measuredSenderDependent: boolean): Comparison {
  const withinBps = Math.max(5, Math.abs(prediction.expectedTakeBps) * 0.25)
  const take = {
    predictedBps: prediction.expectedTakeBps, measuredBps: measuredTakeBps, withinBps,
    holds: Math.abs(prediction.expectedTakeBps - measuredTakeBps) <= withinBps,
  }
  const senders = {
    predicted: prediction.treatsSendersDifferently, measured: measuredSenderDependent,
    holds: prediction.treatsSendersDifferently === measuredSenderDependent,
  }
  return { result: take.holds && senders.holds ? 'confirmed' : take.holds || senders.holds ? 'partly confirmed' : 'refuted', take, senders }
}
