import { open } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import type { Address, Hex } from 'viem'

export const manager = '0x498581ff718922c3f8e6a244956af099b2652b2b'
export const router = '0x6ff5693b99212da76ad316178a184ab56d299b43'
export const quoter = '0x0d5e0f971ed27fbff6c2837bf31316121532048d'
export const positionManager = '0x7c5f5a4bbd8fd63184577525326123b519429bdc'
export const multicall3 = '0xca11bde05977b3631167028862be2a173976ca11'
export const usdc = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const weth = '0x4200000000000000000000000000000000000006'
// 0x Deployer: an ERC-721-like registry whose token ids are Settler features and which CREATEs every Settler.
export const settlerDeployer = '0x00000000000004533fe15556b1e086bb1a72ceae'

const defaultRpc = 'https://base-rpc.publicnode.com'
const fallbackRpc = 'https://mainnet.base.org'

export type RpcLog = {
  blockNumber: Hex
  transactionHash: Hex
  logIndex: Hex
  topics: [Hex, ...Hex[]]
  data: Hex
}

export type PoolKey = {
  currency0: Address
  currency1: Address
  fee: number
  tickSpacing: number
  hooks: Address
}

export type Prescreen = {
  block: number
  amountIn: string
  quoterOut: string
  routerPathOut: string | null
  freshPathOut: string | null
  coreOut: string | null
  senderDependent: boolean
  notes: string
}

export type HookedPool = {
  poolId: Hex
  key: PoolKey
  hookPermissions: string[]
  routerSwaps30d: number
  settlerSwaps30d: number
  otherSenders30d: number
  volumeUsd30d: number | null
  prescreen?: Prescreen
}

export type SenderCount = { address: Address; swaps: number; label: string }

export type ScanSummary = {
  rpcHost: string
  windowDays: number
  fromBlock: number
  toBlock: number
  fromTime: string
  toTime: string
  initializeFromBlock: number
  swapLogs: number
  poolsWithSwaps: number
  keysFromInitializeLogs: number
  keysFromPositionManager: number
  keysFromReceipts: number
  unresolvedPools: number
  unresolvedSwaps: number
  unresolvedRoutedSwaps: number
  hooklessPools: number
  hooklessSwaps: number
  hookedPools: number
  hookedPoolsListed: number
  hooks: number
  routedPools: number
  routerSwaps: number
  settlerSwaps: number
  otherSwaps: number
  ethUsd: number
  settlers: { address: Address; source: string; hookedSwaps: number; allSwaps: number }[]
  topHookedSenders: SenderCount[]
}

export const routedFlow = (pool: HookedPool) => pool.routerSwaps30d + pool.settlerSwaps30d

// A variable from the process environment, or else from the repo-root .env. Only the one line asked for is parsed.
export async function setting(name: string): Promise<string | undefined> {
  if (process.env[name]) return process.env[name]
  try {
    const file = await open(new URL('../../.env', import.meta.url))
    for await (const line of file.readLines()) {
      if (new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`).test(line)) {
        const value = parseEnv(line)[name]
        if (value && !value.includes('${')) return value
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export const rpcUrl = async () => await setting('BASE_RPC_URL') ?? defaultRpc

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: Hex) {
    super(message)
  }
}

const transient = (error: unknown) =>
  !(error instanceof RpcError) || [429, 500, 502, 503, 504, -32005, -32011, -32016].includes(error.code)

async function post<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(90_000),
  })
  // Some providers send a JSON-RPC error body with a non-200 status, for example 403 for pruned history.
  const body = await response.json().catch(() => undefined) as
    { result?: T; error?: { code: number; message: string; data?: unknown } } | undefined
  if (!body) throw new RpcError(response.status, `HTTP ${response.status}`)
  if (body.error) {
    const data = typeof body.error.data === 'string' && body.error.data.startsWith('0x') ? body.error.data as Hex : undefined
    throw new RpcError(body.error.code, body.error.message.replaceAll(url, '[RPC endpoint]'), data)
  }
  if (body.result === undefined) throw new Error('Missing RPC result')
  return body.result
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// `at` points the client at another Base endpoint, for example a local anvil fork.
export async function baseRpc(at?: string) {
  const url = at ?? await rpcUrl()
  // The public node allows 1,200 requests a minute per client; stay under it instead of running into 429s.
  const spacing = url === defaultRpc ? 65 : 0
  let nextSlot = 0
  async function rpc<T>(method: string, params: unknown[]): Promise<T> {
    let limited = 0
    for (let attempt = 0; ; attempt++) {
      if (spacing) {
        const slot = Math.max(Date.now(), nextSlot)
        nextSlot = slot + spacing
        await sleep(Math.max(0, slot - Date.now()))
      }
      try {
        return await post<T>(url, method, params)
      } catch (error) {
        if (error instanceof RpcError && error.code === 429 && limited++ < 8) {
          // The limit is a 60-second window, so short backoff cannot clear it.
          await sleep(15_000)
          attempt--
          continue
        }
        if (!transient(error)) throw error
        if (attempt === 6) {
          // The fallback has much tighter log limits, so it only backs up plain calls.
          if (url === defaultRpc && method !== 'eth_getLogs') return post<T>(fallbackRpc, method, params)
          if (error instanceof RpcError) throw error
          throw new Error(`${method} could not reach the Base RPC: ${(error as Error).message}`)
        }
        await sleep(Math.min(500 * 2 ** attempt, 8000))
      }
    }
  }
  if (Number(await rpc<Hex>('eth_chainId', [])) !== 8453) throw new Error('Expected Base mainnet')
  return Object.assign(rpc, { host: new URL(url).host })
}

export type Rpc = Awaited<ReturnType<typeof baseRpc>>

export const prunedHistory = (error: unknown) => error instanceof RpcError && /archive|pruned|history/i.test(error.message)
