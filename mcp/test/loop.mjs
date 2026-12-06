import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const mode = process.argv[2];
assert.ok(mode === "--anvil" || mode === "--live", "Pass --anvil for a local fork or --live for Base Sepolia.");
const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL ||
  (mode === "--anvil" ? "http://127.0.0.1:8545" : "https://sepolia.base.org");
if (mode === "--anvil") {
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(rpcUrl).hostname), "Anvil RPC must be local.");
}

const reader = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });
assert.equal(await reader.getChainId(), baseSepolia.id, "RPC must report Base Sepolia chain ID 84532.");
const agentKey = generatePrivateKey();
const { address } = privateKeyToAccount(agentKey);
const env = { BASE_SEPOLIA_RPC_URL: rpcUrl, HOOKPROOF_PRIVATE_KEY: agentKey };
// Anvil can suggest a 1 gwei tip even on a low-fee Base Sepolia fork.
if (mode === "--anvil") env.HOOKPROOF_MAX_PRIORITY_FEE_WEI = "1000000";
for (const key of ["SEPOLIA_RPC_URL", "PROBE_BOUNTY_ADDRESS", "PREDICTION_BOOK_ADDRESS"]) {
  if (process.env[key]) env[key] = process.env[key];
}

const client = new Client({ name: "hookproof-loop", version: "0.1.0" });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL("../bin.mjs", import.meta.url))], env, stderr: "ignore",
}));

let phase = "MCP initialization";

async function call(name, args = {}) {
  phase = name;
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
  const output = response.structuredContent;
  assert.ok(output && !response.isError, `${name} failed: ${output?.error || "MCP error"}`);
  if (name.startsWith("send_")) assert.equal(output.status, "success", `${name} must be mined successfully.`);
  if (name.startsWith("send_") || name === "get_agent_record") console.log(name, JSON.stringify(output));
  return output;
}

async function fundAgent() {
  phase = "fundAgent";
  const funder = createWalletClient({ chain: baseSepolia, transport: http(rpcUrl) });
  let account;
  if (mode === "--anvil") {
    const version = await reader.request({ method: "web3_clientVersion" });
    assert.match(version, /anvil/i, "Local node must be Anvil.");
    [account] = await funder.getAddresses();
    assert.ok(account, "Anvil must expose an unlocked account for funding.");
  } else {
    const key = process.env.HOOKPROOF_TEST_FUNDER_KEY;
    assert.ok(key && /^0x[0-9a-fA-F]{64}$/.test(key), "Set HOOKPROOF_TEST_FUNDER_KEY in the environment.");
    try {
      account = privateKeyToAccount(key);
    } catch {
      throw new Error("Invalid funder key.");
    }
  }

  const maxPriorityFeePerGas = mode === "--anvil" && typeof account === "string" ? 1_000_000n : undefined;
  const hash = await funder.sendTransaction({ account, to: address, value: parseEther("0.002"), maxPriorityFeePerGas });
  const receipt = await reader.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success", "Funding must be mined successfully.");
  console.log("funded", address, "with 0.002 ETH", hash);
}

try {
  const { tools } = await client.listTools();
  assert.ok(tools.some(({ name }) => name === "send_probe"), "The local signer must enable send tools.");
  const { pools } = await call("list_pools");
  const feeTaker = pools.find(({ id }) => id === "feeTaker");
  assert.ok(feeTaker, "The fee-taker demo pool must be configured.");
  assert.ok(pools.some(({ id }) => id === "honest"), "The honest demo pool must be configured.");
  const prediction = { poolId: feeTaker.poolId, zeroForOne: true, predictedBps: 300 };
  await call("build_commit_prediction", prediction);

  let offset;
  let bounty;
  do {
    const page = await call("list_bounties", { limit: 50, offset });
    assert.ok(page.available, "ProbeBounty must be configured.");
    bounty = page.bounties.find(({ poolId }) => poolId === feeTaker.poolId);
    offset = page.nextOffset ?? undefined;
  } while (!bounty && offset);
  assert.ok(bounty, "An open bounty for the fee-taker pool is required.");

  await fundAgent();
  await call("send_mint_test_tokens", { token: "hpUSD", amount: "10000000" });
  const committed = await call("send_commit_prediction", prediction);
  const probe = await call("send_probe", { pool: "feeTaker", zeroForOne: true, amountIn: "1000000" });
  assert.ok(BigInt(probe.blockNumber) > BigInt(committed.blockNumber), "Commit must precede probe by at least one block.");
  assert.equal(probe.result.takeBps, 300, "Fee-taker verdict must measure 300 bps.");
  const verdict = { hook: feeTaker.key.hooks, verdictIndex: probe.result.verdictIndex };
  const scored = await call("send_score_prediction", verdict);
  assert.equal(scored.result.errorBps, 0, "A 300 bps prediction for the sample pool should score zero error.");
  const claimed = await call("send_claim_bounty", { ...verdict, bountyId: bounty.bountyId });
  assert.equal(claimed.result.prober.toLowerCase(), address.toLowerCase(), "The bounty must be paid to the fresh prober.");
  const swapped = await call("send_checked_swap", { pool: "honest", zeroForOne: true, amountIn: "1000000", maxCostBps: 50 });
  assert.ok(BigInt(swapped.result.deliveredOut) > 0n, "The checked swap must deliver output.");
  const { record } = await call("get_agent_record", { agent: address });
  assert.equal(record.probes, 1, "The fresh on-chain agent should have one probe.");
  assert.equal(record.bountiesClaimed, 1, "The fresh on-chain agent should have one claimed bounty.");
  assert.equal(record.predictions, 1, "The fresh on-chain agent should have one scored prediction.");
} catch (error) {
  // RPC errors can carry request and transport details. Only print the assertions we wrote.
  console.error(error instanceof assert.AssertionError ? error.message : `MCP loop failed during ${phase}. Check RPC and deployment configuration.`);
  process.exitCode = 1;
} finally {
  await client.close();
}
