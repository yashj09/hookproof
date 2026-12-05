import "server-only";

import {
  formatUnits,
  parseAbi,
  parseEventLogs,
  toHex,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";
import { baseReader, type BaseClient } from "@/lib/chain";
import { readCoreTake } from "@/lib/coresim";
import { poolManager, readPoolKey, swapEvent } from "@/lib/pool-manager";

export const transferLimit = 25;

const erc20Metadata = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

async function readToken(client: BaseClient, address: Address) {
  if (address === zeroAddress) return { address, symbol: "ETH", decimals: 18 };
  const [decimals, symbol] = await Promise.all([
    client.readContract({ address, abi: erc20Metadata, functionName: "decimals" }).catch(() => null),
    client.readContract({ address, abi: erc20Metadata, functionName: "symbol" }).catch(() => null),
  ]);
  return { address, symbol: symbol?.trim().slice(0, 24) || null, decimals };
}

type Token = Awaited<ReturnType<typeof readToken>>;

export function tokenAmount(amount: bigint, { decimals, symbol }: Token) {
  return decimals === null
    ? `${amount.toString()} raw units`
    : `${formatUnits(amount, decimals)}${symbol ? ` ${symbol}` : ""}`;
}

async function inBatches<Input, Output>(
  inputs: Input[],
  read: (item: Input) => Promise<Output>,
): Promise<Output[]> {
  const outputs = [];
  for (let i = 0; i < inputs.length; i += 8) {
    outputs.push(...await Promise.all(inputs.slice(i, i + 8).map(read)));
  }
  return outputs;
}

async function readWalletTransactions(client: BaseClient, address: Address) {
  const transfers = await Promise.all([{ fromAddress: address }, { toAddress: address }].map(
    (direction) => client.request({
      method: "alchemy_getAssetTransfers",
      params: [{
        ...direction,
        fromBlock: "0x0",
        category: ["external", "erc20", "internal"],
        excludeZeroValue: false,
        order: "desc",
        maxCount: toHex(transferLimit),
      }],
    }),
  ));
  return [...new Set(transfers.flatMap(({ transfers }) => transfers.map(({ hash }) => hash)))];
}

export async function readHookedSwaps(client: BaseClient, hashes: Hash[]) {
  const receipts = await inBatches(hashes, (hash) => client.getTransactionReceipt({ hash }));
  const logs = parseEventLogs({
    abi: [swapEvent],
    logs: receipts.flatMap(({ logs }) => logs.filter(
      ({ address }) => address.toLowerCase() === poolManager.toLowerCase(),
    )),
    strict: true,
  }).sort((a, b) => {
    if (a.blockNumber === b.blockNumber) return b.logIndex - a.logIndex;
    return a.blockNumber > b.blockNumber ? -1 : 1;
  });

  const firstByPool = new Map(logs.map((log) => [log.args.id, log.blockNumber]));
  const keys = new Map(await inBatches([...firstByPool], async ([id, block]) =>
    [id, await readPoolKey(client, id, block)] as const,
  ));
  const hooked = logs.flatMap((log) => {
    const key = keys.get(log.args.id);
    return key && key.hooks !== zeroAddress ? [{ log, key }] : [];
  });

  const tokens = new Map(await inBatches(
    [...new Set(hooked.flatMap(({ key }) => [key.currency0, key.currency1]))],
    async (address) => [address, await readToken(client, address)] as const,
  ));
  const swapsByBlock = new Map(await inBatches(
    [...new Set(hooked.map(({ log }) => log.blockNumber))],
    async (block) => [
      block,
      await client.getLogs({
        address: poolManager, event: swapEvent, fromBlock: block, toBlock: block, strict: true,
      }).catch(() => null),
    ] as const,
  ));

  return inBatches(hooked, async ({ log, key }) => {
    const { id: poolId, amount0, amount1 } = log.args;
    const { blockNumber, logIndex, transactionHash } = log;
    const blockSwaps = swapsByBlock.get(blockNumber);
    const earlierSwap = blockSwaps?.some((swap) =>
      swap.args.id === poolId && swap.logIndex < logIndex,
    ) ?? null;
    return {
      key, poolId, amount0, amount1, transactionHash, blockNumber, logIndex, earlierSwap,
      token0: tokens.get(key.currency0)!,
      token1: tokens.get(key.currency1)!,
      take: await readCoreTake(client, { key, amount0, amount1, blockNumber }),
    };
  });
}

export async function readWallet(address: Address) {
  try {
    const { client, hasIndexer } = await baseReader();
    if (!hasIndexer) return { status: "needs-indexer" as const };
    const hashes = await readWalletTransactions(client, address);
    return { status: "ready" as const, swaps: await readHookedSwaps(client, hashes) };
  } catch {
    return { status: "unavailable" as const };
  }
}
