import { parseAbi, parseAbiItem, type Address, type PublicClient } from 'viem'
import { baseSepolia } from 'viem/chains'

export type AgentRecord = {
  address: Address
  ensName: string
  probes: number
  slashesWon: number
  bountiesClaimed: number
  bountyWei: string
  predictions: number
  meanErrorBps: number | null
  within5Bps: number
  lastProbeBlock: number | null
}

export type AgentAddresses = {
  probeVerifier: Address
  hookBond?: Address
  probeBounty?: Address
  predictionBook?: Address
  fromBlock?: bigint
}

type AgentClient = Pick<PublicClient, 'getBlockNumber' | 'getLogs' | 'readContract'> & Partial<Pick<PublicClient, 'chain'>>
type EventCounts = Pick<AgentRecord, 'probes' | 'slashesWon' | 'lastProbeBlock'>
type Events = Map<Address, EventCounts>
type Snapshot = { blockNumber: bigint; events: Events }
type EventCache = {
  history?: Snapshot
  latest?: { blockNumber: bigint; result: Promise<Snapshot> }
}

export const probedEvent = parseAbiItem(
  'event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)',
)
const slashedEvent = parseAbiItem(
  'event BondSlashed(bytes32 indexed poolId, uint32 indexed probeId, address indexed prober, uint256 amount)',
)
const bondAbi = parseAbi(['function bond() view returns (address)'])
const bountyAbi = parseAbi(['function earned(address agent) view returns (uint256 totalWei, uint32 claims)'])
const predictionAbi = parseAbi([
  'function stats(address agent) view returns (uint32 scored, uint64 totalErrorBps, uint32 exactWithin5Bps)',
])
const emptyCounts: EventCounts = { probes: 0, slashesWon: 0, lastProbeBlock: null }
const eventCaches = new WeakMap<AgentClient, Map<string, EventCache>>()

async function scanEvents(
  client: AgentClient,
  probeVerifier: Address,
  hookBond: Address,
  previous: Snapshot,
  blockNumber: bigint,
): Promise<Snapshot> {
  if (previous.blockNumber >= blockNumber) return previous
  const events = new Map(previous.events)
  let fromBlock = previous.blockNumber + 1n
  let range = 50_000n
  while (fromBlock <= blockNumber) {
    const toBlock = fromBlock + range - 1n < blockNumber ? fromBlock + range - 1n : blockNumber
    const filter = { fromBlock, toBlock, strict: true } as const
    const [probes, slashes] = await Promise.all([
      client.getLogs({ ...filter, address: probeVerifier, event: probedEvent }),
      client.getLogs({ ...filter, address: hookBond, event: slashedEvent }),
    ]).catch((error: unknown) => {
      // Public RPCs enforce different maximum ranges.
      if (range > 1n && error instanceof Error && /block range|limited to.*range|query returned more than/i.test(error.message)) {
        range /= 2n
        return [undefined, undefined] as const
      }
      throw error
    })
    if (!probes || !slashes) continue
    for (const log of probes) {
      if (log.blockNumber === null) continue
      const agent = log.args.prober.toLowerCase() as Address
      const counts = events.get(agent) ?? emptyCounts
      events.set(agent, {
        ...counts,
        probes: counts.probes + 1,
        lastProbeBlock: Math.max(counts.lastProbeBlock ?? 0, Number(log.blockNumber)),
      })
    }
    for (const log of slashes) {
      const agent = log.args.prober.toLowerCase() as Address
      const counts = events.get(agent) ?? emptyCounts
      events.set(agent, { ...counts, slashesWon: counts.slashesWon + 1 })
    }
    fromBlock = toBlock + 1n
  }
  return { blockNumber, events }
}

async function agentSnapshot(client: AgentClient, addresses: AgentAddresses): Promise<Snapshot> {
  const { probeVerifier } = addresses
  const fromBlock = addresses.fromBlock ?? (client.chain?.id === baseSepolia.id ? 68_172_000n : 0n)
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  if (blockNumber < fromBlock) return { blockNumber, events: new Map() }

  let caches = eventCaches.get(client)
  if (!caches) {
    caches = new Map()
    eventCaches.set(client, caches)
  }
  const key = `${probeVerifier.toLowerCase()}:${addresses.hookBond?.toLowerCase() ?? ''}:${fromBlock}`
  let cache = caches.get(key)
  if (!cache) {
    cache = {}
    caches.set(key, cache)
  }
  const previous = cache.latest
  if (previous?.blockNumber === blockNumber) return previous.result

  const result = (async () => {
    await previous?.result.catch(() => undefined)
    const hookBond = addresses.hookBond ?? await client.readContract({
      address: probeVerifier, abi: bondAbi, functionName: 'bond', blockNumber,
    })
    // Re-read recent logs when the head moves so shallow reorgs do not accumulate.
    const cutoff = blockNumber - 64n
    const history = cache.history && cache.history.blockNumber <= cutoff
      ? cache.history
      : { blockNumber: fromBlock - 1n, events: new Map<Address, EventCounts>() }
    cache.history = await scanEvents(client, probeVerifier, hookBond, history, cutoff)
    return scanEvents(client, probeVerifier, hookBond, cache.history, blockNumber)
  })()
  cache.latest = { blockNumber, result }
  try {
    return await result
  } catch (error) {
    if (cache.latest?.result === result) cache.latest = undefined
    throw error
  }
}

async function recordAt(
  client: AgentClient,
  { probeBounty, predictionBook }: AgentAddresses,
  agent: Address,
  { blockNumber, events }: Snapshot,
): Promise<AgentRecord> {
  const address = agent.toLowerCase() as Address
  const args = [address] as const
  const { probes, slashesWon, lastProbeBlock } = events.get(address) ?? emptyCounts
  const [[bountyWei, bountiesClaimed], [predictions, totalErrorBps, within5Bps]] = await Promise.all([
    probeBounty ? client.readContract({
      address: probeBounty, abi: bountyAbi, functionName: 'earned', args, blockNumber,
    }) : [0n, 0] as const,
    predictionBook ? client.readContract({
      address: predictionBook, abi: predictionAbi, functionName: 'stats', args, blockNumber,
    }) : [0, 0n, 0] as const,
  ])
  return {
    address,
    ensName: `${address}.prober.hookproof.eth`,
    probes,
    slashesWon,
    bountiesClaimed,
    bountyWei: bountyWei.toString(),
    predictions,
    meanErrorBps: predictions === 0 ? null : Number(totalErrorBps) / predictions,
    within5Bps,
    lastProbeBlock,
  }
}

export async function readAgentRecordWithBlock(client: AgentClient, addresses: AgentAddresses, agent: Address) {
  const snapshot = await agentSnapshot(client, addresses)
  return { record: await recordAt(client, addresses, agent, snapshot), blockNumber: snapshot.blockNumber }
}

export async function readAgentRecord(client: AgentClient, addresses: AgentAddresses, agent: Address): Promise<AgentRecord> {
  return (await readAgentRecordWithBlock(client, addresses, agent)).record
}

export async function listAgents(client: AgentClient, addresses: AgentAddresses): Promise<AgentRecord[]> {
  const snapshot = await agentSnapshot(client, addresses)
  const probers = [...snapshot.events].filter(([, { probes }]) => probes > 0).map(([address]) => address)
  return Promise.all(probers.sort().map((agent) => recordAt(client, addresses, agent, snapshot)))
}
