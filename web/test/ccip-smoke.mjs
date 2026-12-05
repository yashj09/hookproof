import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import {
  decodeAbiParameters, encodeAbiParameters, encodeFunctionData, encodePacked, keccak256,
  parseAbi, parseAbiParameters, recoverAddress, toHex, toFunctionSelector,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { namehash, packetToBytes } from "viem/ens";

const registry = "0x0000000000000000000000000000000000001000";
const sender = "0x0000000000000000000000000000000000002000";
const hook = "0x0000000000000000000000000000000000003000";
const name = `${hook}.hookproof.eth`;
const key = "hookproof.verdict";
const baseBlock = 123n;
const tip = 350_000n;
const poolId = toHex(1, { size: 32 });
const fields = "address hook, bytes32 poolId, uint64 blockNumber, uint32 probeId, bool zeroForOne, uint128 amountIn, uint128 quoterOut, uint128 routerOut, uint128 freshOut, uint128 actualOut, uint128 coreOut, int256 takeVsCore, uint16 takeBps, uint8 flags";
const verdict = [hook, poolId, baseBlock, 1, true, 100_000n, 99_000n, 0n, 98_000n, 98_000n, 100_000n, 2_000n, 200, 7];
const uint = parseAbiParameters("uint256");
const missingResolver = toFunctionSelector("ResolverNotFound(bytes)");
const walletRanges = [];
let hasDeliveredOut = true;
const rpc = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const { id, method, params } = JSON.parse(Buffer.concat(chunks));
  let result;
  if (method === "eth_blockNumber") result = toHex(tip);
  if (method === "eth_getBlockByNumber") {
    const number = BigInt(params[0]);
    result = { number: params[0], hash: `0x${number.toString(16).padStart(64, "0")}`, timestamp: toHex(1_700_000_000n + number / 5n), transactions: [] };
  }
  if (method === "eth_getLogs") {
    if (!params[0].address) walletRanges.push(params[0]);
    result = [];
  }
  if (method === "eth_call" && params[0].to.toLowerCase() === registry) {
    const selector = params[0].data.slice(0, 10);
    if (selector === toFunctionSelector("verdictCount(address)")) {
      result = encodeAbiParameters(uint, [BigInt(params[0].data.endsWith(hook.slice(2)))]);
    }
    if (selector === toFunctionSelector("latest(address)")) {
      result = encodeAbiParameters(parseAbiParameters(`(${fields})`), [verdict]);
    }
    if (selector === toFunctionSelector("verdicts(address,uint256)")) {
      result = encodeAbiParameters(parseAbiParameters(fields), verdict);
    }
    if (selector === toFunctionSelector("pathFailures(uint32)")) result = encodeAbiParameters(uint, [2n]);
    if (selector === toFunctionSelector("deliveredOut(uint32)")) {
      result = hasDeliveredOut ? encodeAbiParameters(uint, [97_500n]) : "0x";
    }
  }
  if (method === "eth_call" && params[0].to.toLowerCase() === "0x24e1d8e068620b647ca097f961a61055f4f42d72") {
    const data = missingResolver + encodeAbiParameters(parseAbiParameters("bytes"), ["0x"]).slice(2);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted", data } }));
    return;
  }
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
});

const textCall = encodeFunctionData({
  abi: parseAbi(["function text(bytes32 node, string key) view returns (string)"]),
  args: [namehash(name), key],
});
const data = encodeFunctionData({
  abi: parseAbi(["function resolve(bytes name, bytes data) view returns (bytes)"]),
  args: [toHex(packetToBytes(name)), textCall],
});

async function withApp(signerKey, run) {
  const rpcUrl = `http://127.0.0.1:${rpc.address().port}`;
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "0"], {
    env: {
      PATH: process.env.PATH,
      NEXT_TELEMETRY_DISABLED: "1",
      BASE_RPC_URL: rpcUrl,
      SEPOLIA_RPC_URL: rpcUrl,
      PROBE_VERIFIER_ADDRESS: registry,
      GATEWAY_SIGNER_PRIVATE_KEY: signerKey,
      HOOKPROOF_WEB_URL: "http://localhost",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  try {
    let output = "";
    for await (const chunk of child.stdout) {
      output += chunk;
      const url = output.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      if (url) {
        for (let attempt = 0; attempt < 40; attempt++) {
          const ready = await fetch(url).catch(() => null);
          if (ready?.ok) return await run(url);
          await delay(50);
        }
        break;
      }
    }
    throw new Error("Next.js test server did not start");
  } finally {
    child.kill();
    await exited;
  }
}

rpc.listen(0, "127.0.0.1");
await once(rpc, "listening");
try {
  const privateKey = generatePrivateKey();
  const signer = privateKeyToAccount(privateKey).address;
  const post = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sender, data }) };
  await withApp(privateKey, async (url) => {
    for (const [method, path, options] of [
      ["GET", `/${sender}/${data}.json`],
      ["POST", "", post],
    ]) {
      const response = await fetch(`${url}/api/ccip${path}`, options);
      assert.equal(response.status, 200, `${method} returns a signed response`);
      const body = await response.json();
      const [result, expires, signature] = decodeAbiParameters(parseAbiParameters("bytes result, uint64 expires, bytes signature"), body.data);
      const [record, block, signedRegistry] = decodeAbiParameters(parseAbiParameters("bytes record, uint64 baseBlock, address registry"), result);
      const [json] = decodeAbiParameters(parseAbiParameters("string"), record);
      const parsed = JSON.parse(json);
      assert.equal(signedRegistry, registry, "the signed provenance includes the registry");
      assert.equal(block, baseBlock, "the signed provenance includes the probe block");
      assert.equal(parsed.takeBps, 200, "the record contains the take from the verifier");
      assert.ok(expires > BigInt(Math.floor(Date.now() / 1000)), "the signature is still valid");
      const hash = keccak256(encodePacked(
        ["bytes2", "address", "uint64", "bytes32", "bytes32"],
        ["0x1900", sender, expires, keccak256(data), keccak256(result)],
      ));
      assert.equal(await recoverAddress({ hash, signature }), signer, "the signature binds sender, request and result");
      console.log(`${method} ${response.status} · signed verdict for Base block ${block} · registry ${signedRegistry} · take ${parsed.takeBps} bps · signature ${signature}`);
    }

    const html = await (await fetch(`${url}/hook/${hook}`)).text();
    assert.ok(html.includes("Output 2% below an exact hookless re-run"), "the hook page explains the measured difference");
    assert.ok(html.includes("https://basescan.org/block/123"), "the hook page links to the probe block");
    const { config } = JSON.parse(readFileSync(".next/required-server-files.json", "utf8"));
    const abi = JSON.parse(config.env.PROBE_VERIFIER_ABI);
    if (abi.some(({ name }) => name === "pathFailures")) {
      assert.ok(html.includes("Path failed"), "the hook page distinguishes failed paths from zero output");
    }
    if (abi.some(({ name }) => name === "deliveredOut")) {
      assert.ok(html.includes("97,500"), "the hook page shows the output delivered to the recipient");
      hasDeliveredOut = false;
      const older = await (await fetch(`${url}/hook/${hook}`)).text();
      assert.ok(older.includes("Output 2% below an exact hookless re-run"), "a deployment without deliveredOut still serves verdicts");
      assert.ok(!older.includes("Output delivered to recipient"), "an unavailable optional measurement is omitted");
    }
    console.log(`Hook page renders a probe, Base block link and available views (${abi.map(({ name }) => name).join(", ")})`);

    const empty = await (await fetch(`${url}/hook/${sender}`)).text();
    assert.ok(empty.includes("No probe yet for this hook"), "a hook with zero verdicts has an empty state");
    console.log("Hook page renders the empty registry result");

    for (const [query, label, blocks] of [["", "6 hours", 108_000n], ["?hours=24", "24 hours", 432_000n], ["?hours=72", "3 days", 1_296_000n]]) {
      const offset = walletRanges.length;
      const wallet = await (await fetch(`${url}/wallet/${hook}${query}`)).text();
      assert.ok(wallet.replaceAll("<!-- -->", "").includes(`Scanning the last ${label}`), `the wallet streams the ${label} progress state`);
      assert.ok(wallet.includes("No hooked swaps found"), "the completed wallet scan is rendered");
      const ranges = walletRanges.slice(offset);
      const firstBlock = ranges.reduce((min, { fromBlock }) => BigInt(fromBlock) < min ? BigInt(fromBlock) : min, tip);
      assert.equal(firstBlock, tip >= blocks ? tip - blocks + 1n : 0n, `the wallet reads the requested ${label} block window`);
    }
    const queries = walletRanges.length;
    await (await fetch(`${url}/wallet/${hook}`)).text();
    assert.equal(walletRanges.length, queries, "a repeated wallet scan in the same block bucket uses the cache");
    console.log("Wallet streams 6-hour, 24-hour and 3-day scans and reuses the block-bucket cache");
  });
  await withApp("", async (url) => {
    const response = await fetch(`${url}/api/ccip`, post);
    assert.equal(response.status, 503, "the unsigned gateway returns a service error");
    const { error } = await response.json();
    assert.match(error, /signer is not configured/);
    console.log(`POST ${response.status} · ${error}`);
  });
} finally {
  rpc.close();
}
