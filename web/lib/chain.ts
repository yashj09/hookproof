import "server-only";

import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import { createPublicClient, fallback, http } from "viem";
import { base, mainnet } from "viem/chains";

async function baseRpcUrl() {
  if (process.env.BASE_RPC_URL) return process.env.BASE_RPC_URL;

  const input = createReadStream(resolve("..", ".env"), { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (/^\s*(?:export\s+)?BASE_RPC_URL\s*=/.test(line)) {
        return parseEnv(line).BASE_RPC_URL;
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function baseReader() {
  const url = await baseRpcUrl();
  const urls = url ? [url] : ["https://base-rpc.publicnode.com", "https://mainnet.base.org"];
  return createPublicClient({
    chain: base,
    transport: fallback(
      urls.map((endpoint) => http(endpoint, { timeout: 12_000 })),
      { retryCount: 2, retryDelay: 500 },
    ),
  });
}

export type BaseClient = Awaited<ReturnType<typeof baseReader>>;

export function ethereumReader() {
  return createPublicClient({
    chain: mainnet,
    transport: http(process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com", {
      timeout: 8_000,
      retryCount: 1,
    }),
  });
}
