import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  getAddress,
  getContractAddress,
  http,
  keccak256,
  parseAbi,
  parseAbiParameters,
  recoverAddress,
  toHex,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from 'viem'
import { base, sepolia } from 'viem/chains'
import { namehash, packetToBytes } from 'viem/ens'
import { listAgents, readAgentRecord, type AgentRecord } from './agents.ts'
import { createCcipHandler, type CcipRequest } from './handler.ts'

const registrar = '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3'
const registry = '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4'
const usdc = '0x240b0316df57887dbbe58b586508b19e633a14aa'
const deployer = '0x000000000000000000000000000000000000a11c'
const owner = '0x0000000000000000000000000000000000000b0b'
const hook = '0x0000000000000000000000000000000000000040'
const hookName = `${hook}.hookproof.eth`
const agentName = `${deployer}.prober.hookproof.eth`
const unknownAgent = '0x0000000000000000000000000000000000000080'
const unknownAgentName = `${unknownAgent}.prober.hookproof.eth`
const webUrl = 'https://example.invalid/'
const profileAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function addr(bytes32 node) view returns (address)',
  'function contenthash(bytes32 node) view returns (bytes)',
])
const ensAbi = parseAbi([
  'function isAvailable(string) view returns (bool)',
  'function MIN_COMMITMENT_AGE() view returns (uint256)',
  'function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) view returns (bytes32)',
  'function commit(bytes32)',
  'function getRegisterPrice(string,uint64,address) view returns (uint256,uint256)',
  'function register(string,address,bytes32,address,address,uint64,address,bytes32)',
  'function mint(address,uint256)',
  'function approve(address,uint256) returns (bool)',
  'function getTokenId(uint256) view returns (uint256)',
  'function ownerOf(uint256) view returns (address)',
  'function getResolver(string) view returns (address)',
  'function setResolver(uint256,address)',
])
const textAbi = parseAbiParameters('string')
const provenanceAbi = parseAbiParameters('bytes record, uint64 baseBlock, address registry')
const responseAbi = parseAbiParameters('bytes result, uint64 expires, bytes signature')

// Recover the trusted test address from a public signature for each expected response.
const signature: Hex = `0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798${'1'.padStart(64, '0')}1b`

function readArtifact(contract: string): { abi: Abi; bytecode: { object: Hex } } {
  return JSON.parse(readFileSync(new URL(`../out/${contract}.sol/${contract}.json`, import.meta.url), 'utf8'))
}

function resolveRequest(name: string, profile: Hex): Hex {
  return encodeFunctionData({
    abi: profileAbi,
    functionName: 'resolve',
    args: [toHex(packetToBytes(name)), profile],
  })
}

function textRequest(name: string, key: string): Hex {
  return resolveRequest(name, encodeFunctionData({
    abi: profileAbi,
    functionName: 'text',
    args: [namehash(name), key],
  }))
}

function addressRequest(name: string): Hex {
  return resolveRequest(name, encodeFunctionData({
    abi: profileAbi, functionName: 'addr', args: [namehash(name)],
  }))
}

async function startAnvil(chain: typeof base | typeof sepolia, fork: string[] = []) {
  const reservation = createServer()
  reservation.listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const address = reservation.address()
  assert.ok(address && typeof address === 'object')
  const { port } = address
  reservation.close()
  await once(reservation, 'close')
  const rpc = `http://127.0.0.1:${port}`
  const process = spawn('anvil', [
    '--host', '127.0.0.1', '--port', String(port), '--chain-id', String(chain.id),
    '--accounts', '0', '--silent', ...fork,
  ], { stdio: ['ignore', 'ignore', 'inherit'] })
  const transport = http(rpc, { retryCount: 0 })
  const client = createPublicClient({ chain, transport })
  const wallet = createWalletClient({ chain, transport })
  const control = createTestClient({ mode: 'anvil', chain, transport })
  let ready = false
  try {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (process.exitCode !== null) throw new Error(`Anvil exited with code ${process.exitCode}`)
      try {
        ready = (await client.getChainId()) === chain.id
        if (ready) {
          return {
            client,
            wallet,
            control,
            stop: async () => {
              if (process.exitCode !== null || process.signalCode !== null) return
              const exit = once(process, 'exit')
              process.kill()
              await exit
            },
          }
        }
      } catch {
        // Anvil may still be fetching the fork block.
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`Anvil did not start on ${rpc}`)
  } finally {
    if (!ready) process.kill()
  }
}

test('viem resolves Hookproof wildcard records through the Sepolia ENSv2 proxy', { timeout: 180_000 }, async (t) => {
  const forkBlock = process.env.SEPOLIA_FORK_BLOCK ?? '12276688'
  const forkRpc = process.env.SEPOLIA_RPC_URL ?? 'https://sepolia.gateway.tenderly.co'
  const ens = await startAnvil(sepolia, ['--fork-url', forkRpc, '--fork-block-number', forkBlock])
  t.after(ens.stop)
  const baseStub = await startAnvil(base)
  t.after(baseStub.stop)

  for (const { control } of [ens, baseStub]) {
    await control.setBalance({ address: deployer, value: 10n ** 20n })
    await control.impersonateAccount({ address: deployer })
  }

  const probeVerifier = readArtifact('ProbeVerifierStub')
  const deployment = await baseStub.wallet.deployContract({
    account: deployer,
    ...probeVerifier,
    bytecode: probeVerifier.bytecode.object,
    args: [hook],
  })
  const probe = await baseStub.client.waitForTransactionReceipt({ hash: deployment })
  assert.equal(probe.status, 'success')
  assert.ok(probe.contractAddress)
  const probeRegistry = probe.contractAddress
  const gatewayDir = fileURLToPath(new URL('./', import.meta.url))
  const fixtureOut = mkdtempSync(fileURLToPath(new URL('./.fixture-out-', import.meta.url)))
  t.after(() => rmSync(fixtureOut, { recursive: true, force: true }))
  const statsBytecode = execFileSync('forge', [
    'inspect', 'AgentStatsStub', 'bytecode',
    '--root', gatewayDir, '--contracts', 'fixtures', '--out', fixtureOut,
    '--use', '0.8.26', '--no-cache',
  ], { cwd: gatewayDir, encoding: 'utf8' }).trim() as Hex
  const statsDeployment = await baseStub.wallet.deployContract({
    account: deployer,
    abi: parseAbi(['constructor(address slashOnly)']),
    bytecode: statsBytecode,
    args: [owner],
  })
  const stats = await baseStub.client.waitForTransactionReceipt({ hash: statsDeployment })
  assert.equal(stats.status, 'success', 'agent stats fixture deployment')
  assert.ok(stats.contractAddress)
  const agentAddresses = {
    hookBond: stats.contractAddress,
    probeBounty: stats.contractAddress,
    predictionBook: stats.contractAddress,
  }
  const expectedAgent: AgentRecord = {
    address: deployer,
    ensName: agentName,
    probes: 1,
    slashesWon: 1,
    bountiesClaimed: 2,
    bountyWei: '3000000000000000000',
    predictions: 2,
    meanErrorBps: 7.5,
    within5Bps: 1,
    lastProbeBlock: Number(probe.blockNumber),
  }
  const expectedUnknown: AgentRecord = {
    address: unknownAgent,
    ensName: unknownAgentName,
    probes: 0,
    slashesWon: 0,
    bountiesClaimed: 0,
    bountyWei: '0',
    predictions: 0,
    meanErrorBps: null,
    within5Bps: 0,
    lastProbeBlock: null,
  }

  let handle: ReturnType<typeof createCcipHandler>
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const result = await handle(JSON.parse(raw) as CcipRequest)
    response.writeHead(result.status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(result.body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const gatewayAddress = server.address()
  assert.ok(gatewayAddress && typeof gatewayAddress === 'object')
  const gatewayUrl = `http://127.0.0.1:${gatewayAddress.port}/api/ccip`

  async function write(address: Address, functionName: string, args: readonly unknown[], account: Address = deployer) {
    const abi: Abi = ensAbi
    const hash = await ens.wallet.writeContract({ account, address, abi, functionName, args })
    const receipt = await ens.client.waitForTransactionReceipt({ hash })
    assert.equal(receipt.status, 'success', functionName)
  }

  const label = 'hookproof'
  const available = await ens.client.readContract({
    address: registrar, abi: ensAbi, functionName: 'isAvailable', args: [label],
  })
  if (available) {
    const duration = 31_536_000n
    const registration = [
      label, owner, keccak256(toHex('Hookproof fork fixture')), zeroAddress, zeroAddress, duration,
    ] as const
    const commitment = await ens.client.readContract({
      address: registrar, abi: ensAbi, functionName: 'makeCommitment', args: [...registration, zeroHash],
    })
    await write(registrar, 'commit', [commitment])
    const age = await ens.client.readContract({ address: registrar, abi: ensAbi, functionName: 'MIN_COMMITMENT_AGE' })
    await ens.control.increaseTime({ seconds: Number(age) + 1 })
    await ens.control.mine({ blocks: 1 })
    const [price, premium] = await ens.client.readContract({
      address: registrar, abi: ensAbi, functionName: 'getRegisterPrice', args: [label, duration, usdc],
    })
    await write(usdc, 'mint', [deployer, price + premium])
    await write(usdc, 'approve', [registrar, price + premium])
    await write(registrar, 'register', [...registration, usdc, zeroHash])
  }
  const tokenId = await ens.client.readContract({
    address: registry, abi: ensAbi, functionName: 'getTokenId', args: [BigInt(keccak256(toHex(label)))],
  })
  const nameOwner = await ens.client.readContract({
    address: registry, abi: ensAbi, functionName: 'ownerOf', args: [tokenId],
  })
  assert.notEqual(nameOwner, zeroAddress, 'registered .eth name has a current owner')
  await ens.control.setBalance({ address: nameOwner, value: 10n ** 19n })
  await ens.control.impersonateAccount({ address: nameOwner })
  console.log(`Sepolia fork block ${forkBlock}, registered hookproof.eth token ${tokenId}`)

  const config = { client: baseStub.client, registry: probeRegistry, webUrl, agentAddresses }
  const resolver = readArtifact('HookproofResolver')
  const mcpUrl = new URL('/api/mcp', webUrl).href
  const records = [
    [hookName, 'hookproof.takeBps', '185', probe.blockNumber],
    [hookName, 'hookproof.probeTx', deployment, probe.blockNumber],
    ['prober.hookproof.eth', 'agent-endpoint[web]', webUrl, 0n],
    ['prober.hookproof.eth', 'agent-endpoint[mcp]', mcpUrl, 0n],
    ['hookproof.eth', 'agent-endpoint[mcp]', mcpUrl, 0n],
    [agentName, 'hookproof.record', JSON.stringify(expectedAgent), stats.blockNumber],
    [agentName, 'url', new URL(`/agents/${deployer}`, webUrl).href, 0n],
    [unknownAgentName, 'hookproof.record', JSON.stringify(expectedUnknown), stats.blockNumber],
    [agentName, null, deployer, 0n],
    [unknownAgentName, null, unknownAgent, 0n],
  ] as const
  for (const [name, key, expected, baseBlock] of records) {
    const nonce = await ens.client.getTransactionCount({ address: deployer })
    const target = getContractAddress({ from: deployer, nonce: BigInt(nonce) })
    const now = (await ens.client.getBlock()).timestamp
    const request = key === null ? addressRequest(name) : textRequest(name, key)
    const record = key === null
      ? encodeAbiParameters(parseAbiParameters('address'), [expected])
      : encodeAbiParameters(textAbi, [expected])
    const result = encodeAbiParameters(provenanceAbi, [record, baseBlock, probeRegistry])
    const hash = keccak256(encodePacked(
      ['bytes2', 'address', 'uint64', 'bytes32', 'bytes32'],
      ['0x1900', target, now + 300n, keccak256(request), keccak256(result)],
    ))
    const signer = await recoverAddress({ hash, signature })
    const deployHash = await ens.wallet.deployContract({
      account: deployer,
      abi: resolver.abi,
      bytecode: resolver.bytecode.object,
      args: [signer, gatewayUrl],
    })
    const receipt = await ens.client.waitForTransactionReceipt({ hash: deployHash })
    assert.ok(receipt.contractAddress)
    assert.equal(getAddress(receipt.contractAddress), target, 'signature binds the deployed resolver')
    await write(registry, 'setResolver', [tokenId, target], nameOwner)

    let gatewayCalls = 0
    handle = createCcipHandler({
      ...config,
      now: () => Number(now),
      sign: async (actual) => {
        gatewayCalls++
        assert.equal(actual, hash, 'gateway signs the requested record and Base provenance')
        return signature
      },
    })
    const resolved = key === null
      ? (await ens.client.getEnsAddress({ name, strict: true }))?.toLowerCase()
      : await ens.client.getEnsText({ name, key, strict: true })
    assert.equal(gatewayCalls, 1, 'viem called the HTTP gateway')
    assert.equal(resolved, expected, key ?? 'addr')
    console.log(`${name} ${key ?? 'addr'} = ${resolved}`)
  }

  handle = createCcipHandler({ ...config, sign: async () => signature })
  async function gatewayRecord(data: Hex) {
    const { status, body } = await handle({ sender: deployer, data })
    assert.equal(status, 200)
    const [result] = decodeAbiParameters(responseAbi, body.data)
    return decodeAbiParameters(provenanceAbi, result)
  }

  const [summary, signedBlock, signedRegistry] = await gatewayRecord(textRequest(hookName, 'hookproof.verdict'))
  const verdict = JSON.parse(decodeAbiParameters(textAbi, summary)[0])
  assert.equal(verdict.flags, 6, 'verdict summary keeps the flag mask')
  assert.equal(verdict.probeTx, deployment, 'verdict summary points at the emitted Probed event')
  assert.equal(verdict.baseBlock, probe.blockNumber.toString(), 'verdict summary includes the Base block')
  assert.equal(signedBlock, probe.blockNumber)
  assert.equal(getAddress(signedRegistry), getAddress(probeRegistry))
  const unknown = '0x0000000000000000000000000000000000000080.hookproof.eth'
  const [unknownResult] = await gatewayRecord(textRequest(unknown, 'hookproof.verdict'))
  assert.equal(JSON.parse(decodeAbiParameters(textAbi, unknownResult)[0]).status, 'no probe yet')
  const [malformedResult] = await gatewayRecord(textRequest('invalid.hookproof.eth', 'hookproof.verdict'))
  assert.equal(decodeAbiParameters(textAbi, malformedResult)[0], '')
  const [empty] = await gatewayRecord(resolveRequest(hookName, encodeFunctionData({
    abi: profileAbi, functionName: 'contenthash', args: [namehash(hookName)],
  })))
  assert.equal(empty, '0x', 'unsupported resolver profiles are absent')
  const [address] = await gatewayRecord(resolveRequest(hookName, encodeFunctionData({
    abi: profileAbi, functionName: 'addr', args: [namehash(hookName)],
  })))
  assert.equal(decodeAbiParameters(parseAbiParameters('address'), address)[0], hook)
  console.log('Gateway verified verdict JSON, Base provenance, unknown and malformed names, unsupported profiles, and addr')

  const agentText = {
    'hookproof.probes': '1',
    'hookproof.slashesWon': '1',
    'hookproof.bountiesClaimed': '2',
    'hookproof.bountyWei': '3000000000000000000',
    'hookproof.predictions': '2',
    'hookproof.meanErrorBps': '7.5',
    'hookproof.lastProbeBlock': probe.blockNumber.toString(),
  }
  for (const [key, expected] of Object.entries(agentText)) {
    const [known, knownBlock] = await gatewayRecord(textRequest(agentName, key))
    assert.equal(decodeAbiParameters(textAbi, known)[0], expected, key)
    assert.equal(knownBlock, stats.blockNumber, `${key} is read at the signed snapshot block`)
    const [unknown] = await gatewayRecord(textRequest(unknownAgentName, key))
    assert.equal(decodeAbiParameters(textAbi, unknown)[0], '0', `unknown agent ${key}`)
  }
  const [context] = await gatewayRecord(textRequest(agentName, 'agent-context'))
  assert.match(decodeAbiParameters(textAbi, context)[0], /2 predictions at a mean error of 7\.5 bps \(1 within 5 bps\)/)
  const [badNode] = await gatewayRecord(resolveRequest(agentName, encodeFunctionData({
    abi: profileAbi, functionName: 'addr', args: [namehash(unknownAgentName)],
  })))
  assert.equal(decodeAbiParameters(parseAbiParameters('address'), badNode)[0], zeroAddress, 'agent DNS name must match the requested node')
  const agents = await listAgents(baseStub.client, { probeVerifier: probeRegistry, ...agentAddresses })
  assert.deepEqual(agents, [expectedAgent], 'only addresses with Probed events appear in the agent list')
  const withoutOptionalContracts = await readAgentRecord(baseStub.client, {
    probeVerifier: probeRegistry, hookBond: stats.contractAddress,
  }, getAddress(deployer))
  assert.deepEqual(withoutOptionalContracts, {
    ...expectedAgent,
    bountiesClaimed: 0,
    bountyWei: '0',
    predictions: 0,
    meanErrorBps: null,
    within5Bps: 0,
  }, 'optional contract addresses leave bounty and prediction fields at their defaults')
  console.log('Gateway verified agent text fields, agent context, node binding, listAgents, and optional contract defaults')
})
