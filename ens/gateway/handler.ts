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
  parseAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base, baseSepolia } from 'viem/chains'
import { namehash, packetToBytes } from 'viem/ens'
import { probedEvent, readAgentRecordWithBlock, type AgentAddresses, type AgentRecord } from './agents.ts'

// Verdicts live on Base mainnet or, for the testnet demo, Base Sepolia.
const verdictChain = process.env.HOOKPROOF_CHAIN_ID === String(baseSepolia.id) ? baseSepolia : base
const defaultRpc = verdictChain === baseSepolia ? 'https://base-sepolia-rpc.publicnode.com' : 'https://base-rpc.publicnode.com'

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
const rootName = 'hookproof.eth'
const proberName = `prober.${rootName}`
const rootPacket = packetToBytes(rootName)
const proberPacket = packetToBytes(proberName)
const provenanceAbi = parseAbiParameters('bytes record, uint64 baseBlock, address registry')
const responseAbi = parseAbiParameters('bytes result, uint64 expires, bytes signature')
const textAbi = parseAbiParameters('string')
const addressAbi = parseAbiParameters('address')
const bytesAbi = parseAbiParameters('bytes')
const verdictKeys = new Set([
  'hookproof.verdict', 'hookproof.takeBps', 'hookproof.flags', 'hookproof.probeTx', 'hookproof.baseBlock',
])
const agentFields = new Map<string, keyof AgentRecord>([
  ['hookproof.probes', 'probes'],
  ['hookproof.slashesWon', 'slashesWon'],
  ['hookproof.bountiesClaimed', 'bountiesClaimed'],
  ['hookproof.bountyWei', 'bountyWei'],
  ['hookproof.predictions', 'predictions'],
  ['hookproof.meanErrorBps', 'meanErrorBps'],
  ['hookproof.lastProbeBlock', 'lastProbeBlock'],
])
const agentContext = 'Hookproof Prober measures how Uniswap v4 hooks affect real swaps on Base. Use the web interface to inspect measured output versus a hookless re-run and check the underlying probe.'

export type CcipRequest = { sender: string; data: Hex }
type CcipResponse = { status: number; body: { data: Hex } }
type GatewayConfig = {
  client: Pick<PublicClient, 'getBlockNumber' | 'readContract' | 'getLogs'> & Partial<Pick<PublicClient, 'chain'>>
  registry: Address
  agentAddresses?: Omit<AgentAddresses, 'probeVerifier'>
  webUrl: string
  sign: (hash: Hex) => Promise<Hex>
  now?: () => number
}

function addressLabel(bytes: Uint8Array, suffix: Uint8Array): Address | undefined {
  const size = bytes[0]
  if (size !== 42 || bytes.length !== 1 + size + suffix.length) return
  if (!suffix.every((byte, index) => bytes[1 + size + index] === byte)) return
  const label = String.fromCharCode(...bytes.subarray(1, 1 + size))
  if (/^0x[0-9a-f]{40}$/.test(label)) return label as Address
}

function resolvedName(dnsName: Hex) {
  const bytes = fromHex(dnsName, 'bytes')
  if (bytes.length === rootPacket.length && rootPacket.every((byte, index) => bytes[index] === byte)) {
    return { name: rootName, kind: 'root' } as const
  }
  if (bytes.length === proberPacket.length && proberPacket.every((byte, index) => bytes[index] === byte)) {
    return { name: proberName, kind: 'prober' } as const
  }
  const agent = addressLabel(bytes, proberPacket)
  if (agent) return { name: `${agent}.${proberName}`, kind: 'agent', address: agent } as const
  const hook = addressLabel(bytes, rootPacket)
  if (hook) return { name: `${hook}.${rootName}`, kind: 'hook', address: hook } as const
}

function describeAgent(record: AgentRecord): string {
  const lastProbe = record.lastProbeBlock === null ? '' : `, with the latest probe at Base block ${record.lastProbeBlock}`
  const accuracy = record.meanErrorBps === null ? '' : ` at a mean error of ${record.meanErrorBps} bps`
  return `This Hookproof prober recorded ${record.probes} probes${lastProbe}, won ${record.slashesWon} slashes, claimed ${record.bountiesClaimed} bounties totaling ${record.bountyWei} wei, and scored ${record.predictions} predictions${accuracy} (${record.within5Bps} within 5 bps).`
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
  const parsed = resolvedName(name)
  const target = parsed && record.args[0] === namehash(parsed.name) ? parsed : undefined

  if (record.functionName === 'addr') {
    const address = target && 'address' in target ? target.address : undefined
    if (record.args.length === 1) {
      return [encodeAbiParameters(addressAbi, [address ?? zeroAddress]), 0n]
    }
    const coinType = record.args[1]
    const supported = coinType === 60n || coinType === 2147492101n
    return [encodeAbiParameters(bytesAbi, [(supported && address) || '0x']), 0n]
  }

  const key = record.args[1]
  let value = ''
  let baseBlock = 0n
  if ((target?.kind === 'root' || target?.kind === 'prober') && key === 'agent-endpoint[mcp]') {
    value = new URL('/api/mcp', config.webUrl).href
  } else if (target?.kind === 'prober') {
    if (key === 'agent-context') value = agentContext
    if (key === 'agent-endpoint[web]' || key === 'url') value = config.webUrl
  } else if (target?.kind === 'hook') {
    if (key === 'url') value = new URL(`/hook/${target.address}`, config.webUrl).href
    if (verdictKeys.has(key)) ({ value, baseBlock } = await verdictRecord(config, getAddress(target.address), key))
  } else if (target?.kind === 'agent') {
    const field = agentFields.get(key)
    if (key === 'url') value = new URL(`/agents/${target.address}`, config.webUrl).href
    if (field || key === 'hookproof.record' || key === 'agent-context') {
      const { record, blockNumber } = await readAgentRecordWithBlock(config.client, {
        ...config.agentAddresses, probeVerifier: config.registry,
      }, target.address)
      baseBlock = blockNumber
      if (field) value = String(record[field] ?? 0)
      if (key === 'hookproof.record') value = JSON.stringify(record)
      if (key === 'agent-context') value = describeAgent(record)
    }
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

let verdictClient: { rpc: string; client: GatewayConfig['client'] } | undefined

export async function handleCcipRequest(request: CcipRequest): Promise<CcipResponse> {
  const {
    PROBE_VERIFIER_ADDRESS, GATEWAY_SIGNER_PRIVATE_KEY, HOOKPROOF_WEB_URL,
    PROBE_BOUNTY_ADDRESS, PREDICTION_BOOK_ADDRESS, HOOK_BOND_ADDRESS,
    VERDICT_RPC_URL, BASE_RPC_URL,
  } = process.env
  if (!PROBE_VERIFIER_ADDRESS || !GATEWAY_SIGNER_PRIVATE_KEY || !HOOKPROOF_WEB_URL) {
    return { status: 503, body: { data: '0x' } }
  }
  try {
    const webUrl = new URL(HOOKPROOF_WEB_URL)
    if (webUrl.protocol !== 'https:' && webUrl.protocol !== 'http:') {
      return { status: 503, body: { data: '0x' } }
    }
    const account = privateKeyToAccount(GATEWAY_SIGNER_PRIVATE_KEY as Hex)
    const rpc = VERDICT_RPC_URL || BASE_RPC_URL || defaultRpc
    if (verdictClient?.rpc !== rpc) {
      verdictClient = { rpc, client: createPublicClient({ chain: verdictChain, transport: http(rpc) }) }
    }
    return createCcipHandler({
      client: verdictClient.client,
      registry: getAddress(PROBE_VERIFIER_ADDRESS),
      agentAddresses: {
        hookBond: HOOK_BOND_ADDRESS ? getAddress(HOOK_BOND_ADDRESS) : undefined,
        probeBounty: PROBE_BOUNTY_ADDRESS ? getAddress(PROBE_BOUNTY_ADDRESS) : undefined,
        predictionBook: PREDICTION_BOOK_ADDRESS ? getAddress(PREDICTION_BOOK_ADDRESS) : undefined,
      },
      webUrl: webUrl.href,
      sign: (hash) => account.sign({ hash }),
    })(request)
  } catch {
    return { status: 503, body: { data: '0x' } }
  }
}
