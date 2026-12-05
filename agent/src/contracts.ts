import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Abi, Address, Hex } from 'viem'
import { cache, writeJson } from './data.js'

const run = promisify(execFile)
const repo = fileURLToPath(new URL('../../', import.meta.url))

// A copy of the committed contracts, so a build never reads or writes the contracts lane's working tree.
export const contractsRoot = join(cache, 'contracts-head')
export const forgeOut = join(cache, 'forge-out')
export const forgeBroadcast = join(cache, 'forge-broadcast')

export const forgeDirs = ['--root', contractsRoot, '--out', forgeOut, '--cache-path', join(cache, 'forge-cache')]

export async function buildContracts(): Promise<string> {
  await rm(contractsRoot, { recursive: true, force: true })
  await mkdir(contractsRoot, { recursive: true })
  const { stdout: commit } = await run('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'])
  await run('sh', ['-c', 'git -C "$0" archive HEAD:contracts foundry.toml src script | tar -x -C "$1"', repo, contractsRoot])
  await symlink(join(repo, 'contracts', 'lib'), join(contractsRoot, 'lib'))
  await run('forge', ['build', ...forgeDirs, '--skip', 'test', '--quiet'], { maxBuffer: 64 << 20 })
  return commit.trim()
}

type Artifact = { abi: Abi; deployedBytecode: { object: Hex } }

export async function artifact(name: string): Promise<Artifact> {
  const path = join(forgeOut, `${name}.sol`, `${name}.json`)
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Artifact
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    throw new Error(`${path} is missing. Run \`pnpm contracts\` first.`)
  }
}

export type ForkDeployment = { rpc: string; block: number; deployer: Address; verifier: Address; bond: Address; checkedSwap: Address; lens: Address }
export const forkDeploymentPath = join(cache, 'fork-deployment.json')

async function call<T>(rpc: string, method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch(rpc, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = await response.json() as { result?: T; error?: { message: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result as T
}

// True only for an anvil node, which is the one place the agent may deploy or cheat balances.
export const isAnvil = (rpc: string) => call(rpc, 'anvil_nodeInfo').then(() => true, () => false)

// Runs contracts/script/Deploy.s.sol against a local anvil fork from the node's own unlocked dev account. No key is involved.
export async function deployToFork(rpc: string): Promise<ForkDeployment> {
  if (!await isAnvil(rpc)) throw new Error(`${rpc} is not an anvil node; refusing to deploy`)
  const [deployer] = await call<Address[]>(rpc, 'eth_accounts')
  await run('forge', [
    'script', join(contractsRoot, 'script', 'Deploy.s.sol'), ...forgeDirs, '--rpc-url', rpc, '--broadcast', '--unlocked', '--sender', deployer,
  ], { maxBuffer: 64 << 20, env: { ...process.env, FOUNDRY_BROADCAST: forgeBroadcast } })
  type Broadcast = { returns: Record<string, { value: Address }> }
  const { returns } = JSON.parse(await readFile(join(forgeBroadcast, 'Deploy.s.sol', '8453', 'run-latest.json'), 'utf8')) as Broadcast
  const deployment: ForkDeployment = {
    rpc, block: Number(await call<Hex>(rpc, 'eth_blockNumber')), deployer,
    verifier: returns.verifier.value, bond: returns.bond.value, checkedSwap: returns.checkedSwap.value, lens: returns.lens.value,
  }
  await writeJson(forkDeploymentPath, deployment)
  return deployment
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fork = process.argv.indexOf('--fork')
  if (fork > 0) {
    const deployment = await deployToFork(process.argv[fork + 1] ?? 'http://127.0.0.1:8545')
    console.log(`Deployed to the anvil fork at ${deployment.rpc} from ${deployment.deployer}`)
    console.log(`ProbeVerifier ${deployment.verifier}\nHookBond ${deployment.bond}\nCheckedSwap ${deployment.checkedSwap}\nCoreSimLens ${deployment.lens}`)
    process.exit(0)
  }

  const commit = await buildContracts()
  console.log(`Built contracts at commit ${commit} into ${forgeOut}`)
}
