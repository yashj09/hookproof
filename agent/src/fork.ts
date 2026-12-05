import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { rpcUrl } from './base.js'
import { cache, ensureCache } from './data.js'

// Starts a local anvil fork of Base. Anvil reads chain state lazily and gives up on the first upstream error, so it is
// pointed at a small local relay that retries each request with backoff and alternates between the configured RPC and
// Base's public endpoint.

const { values: flags } = parseArgs({
  options: { port: { type: 'string', default: '8545' }, 'relay-port': { type: 'string', default: '8544' }, block: { type: 'string' } },
})

const upstreams = [...new Set([await rpcUrl(), 'https://base-rpc.publicnode.com', 'https://mainnet.base.org'])]
const host = (url: string) => new URL(url).host
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const retryable = /archive|rate limit|too many|timeout|timed out|header not found|not found|missing trie|unavailable|overloaded|internal error/i

type Reply = { result?: unknown; error?: { code: number; message: string } }

async function forward(body: string): Promise<string> {
  let last = 'no attempt made'
  for (let attempt = 0; attempt < 12; attempt++) {
    const url = upstreams[attempt % upstreams.length]
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(30_000),
      })
      const text = await response.text()
      const reply = JSON.parse(text) as Reply
      if (!reply.error && 'result' in reply) return text
      // An error anvil should see as it is, for example invalid params.
      if (reply.error && !retryable.test(reply.error.message) && response.status !== 429) return text
      last = `${host(url)}: ${reply.error?.message.slice(0, 120) ?? `HTTP ${response.status}`}`
    } catch (error) {
      last = `${host(url)}: ${(error as Error).message.slice(0, 120)}`
    }
    await sleep(Math.min(250 * 2 ** Math.floor(attempt / upstreams.length), 4000))
  }
  throw new Error(last)
}

let relayed = 0
const relay = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk))
  request.on('end', async () => {
    const body = Buffer.concat(chunks).toString()
    relayed++
    try {
      response.writeHead(200, { 'content-type': 'application/json' }).end(await forward(body))
    } catch (error) {
      const id = (JSON.parse(body) as { id?: unknown }).id ?? null
      console.error(`relay gave up: ${(error as Error).message}`)
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: `upstream failed after retries: ${(error as Error).message}` } }))
    }
  })
})
await new Promise<void>(resolve => relay.listen(Number(flags['relay-port']), '127.0.0.1', resolve))
const relayUrl = `http://127.0.0.1:${flags['relay-port']}`

const tip = JSON.parse(await forward(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }))) as { result: string }
// A few blocks behind the tip, so every load-balanced backend already has the state.
const block = flags.block ? Number(flags.block) : Number(tip.result) - 10

await ensureCache()
const log = createWriteStream(join(cache, 'anvil.log'))
const anvil = spawn('anvil', [
  '--fork-url', relayUrl, '--fork-block-number', String(block), '--chain-id', '8453', '--port', flags.port!, '--no-rate-limit', '--silent',
], { stdio: ['ignore', 'pipe', 'pipe'] })
anvil.stdout.pipe(log)
anvil.stderr.pipe(log)
anvil.on('exit', code => {
  console.log(`anvil exited with code ${code} after ${relayed} relayed requests`)
  process.exit(code ?? 1)
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => anvil.kill(signal))

console.log(`Anvil fork of Base at block ${block} on http://127.0.0.1:${flags.port}`)
console.log(`Upstream through the retrying relay at ${relayUrl}: ${upstreams.map(host).join(', then ')}`)
console.log(`Anvil log: ${join(cache, 'anvil.log')}`)
