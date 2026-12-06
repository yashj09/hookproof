import {
  createPublicClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodePacked,
  fromHex,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseAbi,
  parseAbiItem,
  parseAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base, baseSepolia } from 'viem/chains'

// Verdicts live on Base mainnet or, for the testnet demo, Base Sepolia.
const verdictChain = process.env.HOOKPROOF_CHAIN_ID === String(baseSepolia.id) ? baseSepolia : base
const defaultRpc = verdictChain === baseSepolia ? 'https://sepolia.base.org' : 'https://base-rpc.publicnode.com'
import { namehash, packetToBytes } from 'viem/ens'

const resolveAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes)'])
const recordAbi = parseAbi([
  'function text(bytes32 node, string key) view returns (string)',
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
])
const verifierAbi = parseAbi([
  'struct Verdict { address hook; bytes32 poolId; uint64 blockNumber; uint32 probeId; bool zeroForOne; uint128 amountIn; uint128 quoterOut; uint128 routerOut; uint128 freshOut; uint128 actualOut; uint128 coreOut; int256 takeVsCore; uint16 takeBps; uint8 flags; }',
  'function latest(address hook) view returns (Verdict)',
  'function verdictCount(address hook) view returns (uint256)',
])
const probedEvent = parseAbiItem(
  'event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)',
)
const wildcardSuffix = packetToBytes('hookproof.eth')
const provenanceAbi = parseAbiParameters('bytes record, uint64 baseBlock, address registry')
const responseAbi = parseAbiParameters('bytes result, uint64 expires, bytes signature')
const textAbi = parseAbiParameters('string')
const addressAbi = parseAbiParameters('address')
const bytesAbi = parseAbiParameters('bytes')
const verdictKeys = new Set([
  'hookproof.verdict', 'hookproof.takeBps', 'hookproof.flags', 'hookproof.probeTx', 'hookproof.baseBlock',
])
const agentContext = 'Hookproof Prober measures how Uniswap v4 hooks affect real swaps on Base. Use the web interface to inspect measured output versus a hookless re-run and check the underlying probe.'

export type CcipRequest = { sender: string; data: Hex }
type CcipResponse = { status: number; body: { data: Hex } }
type GatewayConfig = {
  client: Pick<PublicClient, 'getBlockNumber' | 'readContract' | 'getLogs'>
  registry: Address
  webUrl: string
  sign: (hash: Hex) => Promise<Hex>
  now?: () => number
}

function wildcardLabel(dnsName: Hex): string | undefined {
  const bytes = fromHex(dnsName, 'bytes')
  const size = bytes[0]
  if (!size || size > 63 || bytes.length !== 1 + size + wildcardSuffix.length) return
  if (!wildcardSuffix.every((byte, index) => bytes[1 + size + index] === byte)) return
  return String.fromCharCode(...bytes.subarray(1, 1 + size))
}

function probeJson(
  value: { [key: string]: string | number | boolean | bigint },
  baseBlock: bigint,
  registry: Address,
): string {
  return JSON.stringify(
    { ...value, baseBlock, registry, chainId: verdictChain.id },
    (_, field) => typeof field === 'bigint' ? field.toString() : field,
  )
}

async function verdictRecord(config: GatewayConfig, hook: Address, key: string) {
  const { client, registry } = config
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  const call = { address: registry, abi: verifierAbi, args: [hook] as const, blockNumber }
  const count = await client.readContract({ ...call, functionName: 'verdictCount' })
  if (count === 0n) {
    const value = key === 'hookproof.verdict'
      ? probeJson({ hook, status: 'no probe yet' }, blockNumber, registry)
      : ''
    return { value, baseBlock: blockNumber }
  }

  const verdict = await client.readContract({ ...call, functionName: 'latest' })
  if (getAddress(verdict.hook) !== hook || verdict.blockNumber === 0n || verdict.blockNumber > blockNumber) {
    throw new Error('Invalid latest verdict')
  }

  const baseBlock = verdict.blockNumber
  switch (key) {
    case 'hookproof.baseBlock': return { value: baseBlock.toString(), baseBlock }
    case 'hookproof.flags': return { value: String(verdict.flags), baseBlock }
    case 'hookproof.takeBps': return { value: String(verdict.takeBps), baseBlock }
  }

  const logs = await client.getLogs({
    address: registry,
    event: probedEvent,
    args: { hook, poolId: verdict.poolId, probeId: verdict.probeId },
    fromBlock: baseBlock,
    toBlock: baseBlock,
    strict: true,
  })
  const probeTx = logs.length === 1 ? logs[0].transactionHash ?? '' : ''
  if (key === 'hookproof.probeTx') return { value: probeTx, baseBlock }

  const measurement = verdict.takeVsCore > 0n
    ? 'Executed output below the hookless re-run'
    : verdict.takeVsCore < 0n
      ? 'Executed output above the hookless re-run'
      : 'Executed output matched the hookless re-run'
  return { value: probeJson({ ...verdict, measurement, probeTx }, baseBlock, registry), baseBlock }
}

function decodeRecord(data: Hex) {
  try {
    return decodeFunctionData({ abi: recordAbi, data })
  } catch {
    return undefined
  }
}

async function answer(config: GatewayConfig, name: Hex, data: Hex): Promise<[Hex, bigint]> {
  const record = decodeRecord(data)
  if (!record) return ['0x', 0n]
  const label = wildcardLabel(name)
  const hook = label && /^0x[0-9a-f]{40}$/.test(label) ? getAddress(label) : undefined
  const isProber = label === 'prober'
  const matchesNode = (isProber || hook !== undefined) && record.args[0] === namehash(`${label}.hookproof.eth`)

  if (record.functionName === 'addr') {
    if (record.args.length === 1) {
      return [encodeAbiParameters(addressAbi, [matchesNode ? hook ?? zeroAddress : zeroAddress]), 0n]
    }
    const coinType = record.args[1]
    const supported = coinType === 60n || coinType === 2147492101n
    return [encodeAbiParameters(bytesAbi, [matchesNode && supported ? hook ?? '0x' : '0x']), 0n]
  }

  const key = record.args[1]
  let value = ''
  let baseBlock = 0n
  if (matchesNode && isProber) {
    if (key === 'agent-context') value = agentContext
    if (key === 'agent-endpoint[web]' || key === 'url') value = config.webUrl
  } else if (matchesNode && hook) {
    if (key === 'url') value = new URL(`/hook/${label}`, config.webUrl).href
    if (verdictKeys.has(key)) ({ value, baseBlock } = await verdictRecord(config, hook, key))
  }
  return [encodeAbiParameters(textAbi, [value]), baseBlock]
}

export function createCcipHandler(config: GatewayConfig) {
  return async ({ sender, data }: CcipRequest): Promise<CcipResponse> => {
    if (!isAddress(sender, { strict: false })) return { status: 400, body: { data: '0x' } }
    let args: readonly [Hex, Hex]
    try {
      args = decodeFunctionData({ abi: resolveAbi, data }).args
    } catch {
      return { status: 400, body: { data: '0x' } }
    }

    try {
      const [record, baseBlock] = await answer(config, ...args)
      const result = encodeAbiParameters(provenanceAbi, [record, baseBlock, config.registry])
      const expires = BigInt((config.now?.() ?? Math.floor(Date.now() / 1000)) + 300)
      const hash = keccak256(encodePacked(
        ['bytes2', 'address', 'uint64', 'bytes32', 'bytes32'],
        ['0x1900', getAddress(sender), expires, keccak256(data), keccak256(result)],
      ))
      const signature = await config.sign(hash)
      return { status: 200, body: { data: encodeAbiParameters(responseAbi, [result, expires, signature]) } }
    } catch {
      return { status: 503, body: { data: '0x' } }
    }
  }
}

export async function handleCcipRequest(request: CcipRequest): Promise<CcipResponse> {
  const { PROBE_VERIFIER_ADDRESS, GATEWAY_SIGNER_PRIVATE_KEY, HOOKPROOF_WEB_URL } = process.env
  const BASE_RPC_URL = process.env.VERDICT_RPC_URL
  if (!PROBE_VERIFIER_ADDRESS || !GATEWAY_SIGNER_PRIVATE_KEY || !HOOKPROOF_WEB_URL) {
    return { status: 503, body: { data: '0x' } }
  }
  try {
    const webUrl = new URL(HOOKPROOF_WEB_URL)
    if (webUrl.protocol !== 'https:' && webUrl.protocol !== 'http:') {
      return { status: 503, body: { data: '0x' } }
    }
    const account = privateKeyToAccount(GATEWAY_SIGNER_PRIVATE_KEY as Hex)
    return createCcipHandler({
      client: createPublicClient({ chain: verdictChain, transport: http(BASE_RPC_URL || defaultRpc) }),
      registry: getAddress(PROBE_VERIFIER_ADDRESS),
      webUrl: webUrl.href,
      sign: (hash) => account.sign({ hash }),
    })(request)
  } catch {
    return { status: 503, body: { data: '0x' } }
  }
}
