import "server-only";

import {
  BaseError,
  RpcRequestError,
  formatUnits,
  parseAbi,
  parseEventLogs,
  parseAbiItem,
  zeroAddress,
  type Address,
  type Hash,
} from "viem";
import { baseReader, type BaseClient } from "@/lib/chain";
import { readCoreTake } from "@/lib/coresim";
import { poolManager, readPoolKey, swapEvent, type PoolKey } from "@/lib/pool-manager";

const sampleBlocks = 100_000n;
let blockRate: { perHour: bigint; at: bigint } | undefined;

async function blocksPerHour(client: BaseClient, toBlock: bigint) {
  if (blockRate && toBlock - blockRate.at < sampleBlocks) return blockRate.perHour;
  const span = toBlock < sampleBlocks ? toBlock : sampleBlocks;
  const [latest, earlier] = await Promise.all([
    client.getBlock({ blockNumber: toBlock }),
    client.getBlock({ blockNumber: toBlock - span }),
  ]);
  const perHour = (span * 3_600n) / (latest.timestamp - earlier.timestamp);
  blockRate = { perHour, at: toBlock };
  return perHour;
}
const scanBucketBlocks = 30n;
const maxCachedScans = 128;
const maxChunkBlocks = 50_000n;
const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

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

async function readWalletTransactions(client: BaseClient, address: Address, hours: number, toBlock: bigint) {
  const scanBlocks = (await blocksPerHour(client, toBlock)) * BigInt(hours);
  const fromBlock = toBlock >= scanBlocks ? toBlock - scanBlocks + 1n : 0n;

  const results = await Promise.all((["from", "to"] as const).map(async (direction) => {
    const hashes = new Set<Hash>();
    let start = fromBlock;
    let chunkBlocks = maxChunkBlocks;
    let parallelChunks = 1;
    while (start <= toBlock) {
      const ranges = [];
      for (let block = start; block <= toBlock && ranges.length < parallelChunks; block += chunkBlocks) {
        const end = block + chunkBlocks - 1n;
        ranges.push({ fromBlock: block, toBlock: end < toBlock ? end : toBlock });
      }
      try {
        const results = await Promise.all(ranges.map((range) => client.getLogs({
          event: transferEvent, args: { [direction]: address }, ...range, strict: true,
        })));
        for (const logs of results) {
          for (const { transactionHash } of logs) hashes.add(transactionHash);
        }
        start = ranges[ranges.length - 1].toBlock + 1n;
        parallelChunks = 4;
      } catch (error) {
        const rpcError = error instanceof BaseError
          ? error.walk((cause) => cause instanceof RpcRequestError) as RpcRequestError | null
          : null;
        const details = [rpcError?.details, rpcError?.data].filter((value) => typeof value === "string").join(" ");
        if (chunkBlocks === 1n ||
          !/block range|range.{0,40}(?:blocks|limit)|too many (?:logs|results)|response size|query returned more/i.test(details)) {
          throw error;
        }
        const limit = details.match(/(?:maximum|limit of|limited to|up to) (\d+) blocks?/i)?.[1];
        const smaller = limit ? BigInt(limit) : 0n;
        chunkBlocks = smaller > 0n && smaller < chunkBlocks ? smaller : chunkBlocks / 2n;
        parallelChunks = 1;
      }
    }
    return hashes;
  }));
  return { fromBlock, toBlock, hashes: [...new Set(results.flatMap((hashes) => [...hashes]))] };
}

function readWalletLegs(receipt: Awaited<ReturnType<BaseClient["getTransactionReceipt"]>>, key: PoolKey, address: Address) {
  const wallet = address.toLowerCase();
  const currency0 = key.currency0.toLowerCase();
  const currency1 = key.currency1.toLowerCase();
  let net0 = 0n;
  let net1 = 0n;

  for (const { address: token, args: { from, to, value } } of parseEventLogs({
    abi: [transferEvent],
    logs: receipt.logs.filter(({ address: token, data, topics }) =>
      (token.toLowerCase() === currency0 || token.toLowerCase() === currency1) &&
      topics.length === 3 && data.length === 66,
    ),
    strict: true,
  })) {
    const change = (to.toLowerCase() === wallet ? value : 0n) - (from.toLowerCase() === wallet ? value : 0n);
    const currency = token.toLowerCase();
    if (currency === currency0) net0 += change;
    if (currency === currency1) net1 += change;
  }

  if (net0 < 0n && net1 > 0n) return { zeroForOne: true, netInput: -net0, actualOutput: net1 };
  if (net1 < 0n && net0 > 0n) return { zeroForOne: false, netInput: -net1, actualOutput: net0 };
  return null;
}

async function readHookedSwaps(client: BaseClient, hashes: Hash[], address: Address) {
  const receipts = await inBatches(hashes, (hash) => client.getTransactionReceipt({ hash }));
  const logs = receipts.flatMap((receipt) => {
    const swaps = parseEventLogs({
      abi: [swapEvent],
      logs: receipt.logs.filter(({ address }) => address.toLowerCase() === poolManager.toLowerCase()),
      strict: true,
    });
    return swaps.map((log) => ({ log, receipt, singleHop: swaps.length === 1 }));
  }).sort(({ log: a }, { log: b }) => {
    if (a.blockNumber === b.blockNumber) return b.logIndex - a.logIndex;
    return a.blockNumber > b.blockNumber ? -1 : 1;
  });

  const firstByPool = new Map(logs.map(({ log }) => [log.args.id, log.blockNumber]));
  const keys = new Map(await inBatches([...firstByPool], async ([id, block]) =>
    [id, await readPoolKey(client, id, block)] as const,
  ));
  const hooked = logs.flatMap((entry) => {
    const key = keys.get(entry.log.args.id);
    return key && key.hooks !== zeroAddress ? [{ ...entry, key }] : [];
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

  return inBatches(hooked, async ({ log, key, receipt, singleHop }) => {
    const { id: poolId, amount0, amount1 } = log.args;
    const { blockNumber, logIndex, transactionHash } = log;
    const blockSwaps = swapsByBlock.get(blockNumber);
    const earlierSwap = blockSwaps?.some((swap) =>
      swap.args.id === poolId && swap.logIndex < logIndex,
    ) ?? null;
    const nativeLeg = key.currency0 === zeroAddress || key.currency1 === zeroAddress;
    const walletLegs = singleHop && !nativeLeg ? readWalletLegs(receipt, key, address) : null;
    const take = walletLegs
      ? await readCoreTake(client, { key, ...walletLegs, blockNumber })
      : { status: nativeLeg ? "native" as const : "multi-hop" as const };
    return {
      key, poolId, amount0, amount1, transactionHash, blockNumber, logIndex, earlierSwap,
      token0: tokens.get(key.currency0)!,
      token1: tokens.get(key.currency1)!,
      walletLegs, take,
    };
  });
}

export type WalletWindow = 6 | 24 | 72;

async function scanWallet(client: BaseClient, address: Address, hours: WalletWindow, latestBlock: bigint) {
  const { fromBlock, toBlock, hashes } = await readWalletTransactions(client, address, hours, latestBlock);
  return { status: "ready" as const, fromBlock, toBlock, swaps: await readHookedSwaps(client, hashes, address) };
}

const scans = new Map<string, ReturnType<typeof scanWallet>>();

export async function readWallet(address: Address, hours: WalletWindow = 6) {
  try {
    const client = await baseReader();
    const latestBlock = await client.getBlockNumber();
    const key = `${address.toLowerCase()}:${hours}:${latestBlock / scanBucketBlocks}`;
    const cached = scans.get(key);
    if (cached) return await cached;

    const scan = scanWallet(client, address, hours, latestBlock);
    scans.set(key, scan);
    if (scans.size > maxCachedScans) scans.delete(scans.keys().next().value!);
    try {
      return await scan;
    } catch (error) {
      if (scans.get(key) === scan) scans.delete(key);
      throw error;
    }
  } catch {
    return { status: "unavailable" as const };
  }
}
