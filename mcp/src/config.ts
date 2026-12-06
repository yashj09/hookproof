import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, getAddress, http } from "viem";
import { baseSepolia, sepolia } from "viem/chains";
import bundled from "../../contracts/deployments/base-sepolia.json" with { type: "json" };

type Deployment = typeof bundled & { probeBounty?: string; predictionBook?: string; coreSimLens?: string };
const deploymentFile = "contracts/deployments/base-sepolia.json";

function readDeployment(): Deployment {
  // CLI and Next run from different directories. The bundled manifest also works in a prebuilt deployment.
  for (const relative of [deploymentFile, `../${deploymentFile}`]) {
    try {
      return JSON.parse(readFileSync(resolve(relative), "utf8")) as Deployment;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return bundled;
}

const rootSource = "https://github.com/yashj09/hookproof/blob/main/contracts/src/demo/DemoHooks.sol";
const behavior = {
  honest: "Demo control hook that takes no output.",
  feeTaker: "Demo hook that takes 3% of swap output.",
  routerOnly: "Demo hook that only accepts UniversalRouter.",
  senderDiscriminator: "Demo hook that takes 2% unless the sender is UniversalRouter.",
};
const address = (value?: string) => value ? getAddress(value) : undefined;

const defaultRpc = "https://sepolia.base.org";
export const rpcUrl = () => process.env.BASE_SEPOLIA_RPC_URL || process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL
  || defaultRpc;
export const explorer = "https://sepolia.basescan.org";
export const addressLink = (address: string) => `${explorer}/address/${address}`;
export const txLink = (hash: string) => `${explorer}/tx/${hash}`;
export const blockLink = (blockNumber: bigint | number) => `${explorer}/block/${blockNumber}`;
export const baseClient = (url = rpcUrl()) => createPublicClient({
  chain: baseSepolia, transport: http(url, { timeout: 12_000, retryCount: 1 }),
});
export const agentClient = () => baseClient(rpcUrl() === defaultRpc ? "https://base-sepolia-rpc.publicnode.com" : rpcUrl());
export const ensClient = createPublicClient({
  chain: sepolia,
  transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", { timeout: 8_000, retryCount: 0 }),
});

export function config() {
  const deployment = readDeployment();
  return {
    addresses: {
      probeVerifier: getAddress(deployment.probeVerifier),
      fromBlock: 68_171_399n,
      hookBond: getAddress(deployment.hookBond),
      probeBounty: address(process.env.PROBE_BOUNTY_ADDRESS || deployment.probeBounty),
      predictionBook: address(process.env.PREDICTION_BOOK_ADDRESS || deployment.predictionBook),
    },
    coreSimLens: getAddress(process.env.NEXT_PUBLIC_TESTNET_CORESIM_LENS || deployment.coreSimLens || "0xcB78a080Df2420CE94339eFFbCfcF3A3C7Ed775F"),
    checkedSwap: getAddress(deployment.checkedSwap),
    quoter: getAddress(deployment.quoter),
    tokens: deployment.tokens,
    pools: Object.entries(deployment.pools).map(([id, pool]) => ({
      id,
      poolId: pool.poolId as `0x${string}`,
      key: {
        currency0: getAddress(pool.currency0),
        currency1: getAddress(pool.currency1),
        fee: pool.fee,
        tickSpacing: pool.tickSpacing,
        hooks: getAddress(pool.hook),
      },
      description: behavior[id as keyof typeof behavior],
      hookExplorerUrl: addressLink(pool.hook),
      sourceUrl: rootSource,
    })),
  };
}
