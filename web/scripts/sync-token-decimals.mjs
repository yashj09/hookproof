// Reads ERC-20 decimals for every token in data/web-feed.json from Base and writes data/token-decimals.json.
// The feed stores raw token units; the site needs decimals to print human amounts. Run with: node scripts/sync-token-decimals.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, erc20Abi, http, zeroAddress } from "viem";
import { base } from "viem/chains";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const feed = JSON.parse(readFileSync(path("../data/web-feed.json"), "utf8"));
const tokens = [...new Set(feed.pools.flatMap(({ key }) => [key.currency0, key.currency1]))]
  .map((token) => token.toLowerCase()).filter((token) => token !== zeroAddress).sort();

const client = createPublicClient({
  chain: base,
  transport: http(process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com", { timeout: 20_000, retryCount: 3 }),
});
const results = await client.multicall({
  contracts: tokens.map((address) => ({ address, abi: erc20Abi, functionName: "decimals" })),
  batchSize: 4_096,
});

const decimals = { [zeroAddress]: 18 };
let missing = 0;
tokens.forEach((token, index) => {
  if (results[index].status === "success") decimals[token] = results[index].result;
  else missing++;
});
writeFileSync(path("../data/token-decimals.json"), JSON.stringify(decimals, null, 1) + "\n");
console.log(`decimals for ${Object.keys(decimals).length} tokens, ${missing} unreadable`);
