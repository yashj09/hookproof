import "server-only";

import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import { createPublicClient, http, rpcSchema, type Hash, type Hex } from "viem";
import { base, mainnet } from "viem/chains";

type TransfersRpc = [{
  Method: "alchemy_getAssetTransfers";
  Parameters: [{
    fromBlock: Hex;
    fromAddress?: string;
    toAddress?: string;
    category: ("external" | "erc20" | "internal")[];
    excludeZeroValue: boolean;
    order: "desc";
    maxCount: Hex;
  }];
  ReturnType: { transfers: { hash: Hash }[]; pageKey?: string };
}];

async function baseRpcUrl() {
  if (process.env.BASE_RPC_URL) return process.env.BASE_RPC_URL;

  const input = createReadStream(resolve("..", ".env"), { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (/^\s*(?:export\s+)?BASE_RPC_URL\s*=/.test(line)) {
        return parseEnv(line).BASE_RPC_URL || "https://base-rpc.publicnode.com";
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  } finally {
    lines.close();
    input.destroy();
  }

  return "https://base-rpc.publicnode.com";
}

export async function baseReader() {
  const url = await baseRpcUrl();
  const hostname = new URL(url).hostname;
  return {
    hasIndexer: /(?:^|\.)(?:alchemy\.com|alchemyapi\.io)$/.test(hostname),
    client: createPublicClient({
      chain: base,
      rpcSchema: rpcSchema<TransfersRpc>(),
      transport: http(url, { timeout: 8_000, retryCount: 1, batch: true }),
    }),
  };
}

export type BaseClient = Awaited<ReturnType<typeof baseReader>>["client"];

export function ethereumReader() {
  return createPublicClient({
    chain: mainnet,
    transport: http(process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com", {
      timeout: 8_000,
      retryCount: 1,
    }),
  });
}
