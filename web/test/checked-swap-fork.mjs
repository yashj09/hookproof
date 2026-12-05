import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseEnv, promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import {
  ContractFunctionRevertedError, createPublicClient, createWalletClient, erc20Abi,
  http, parseEther, zeroAddress, zeroHash,
} from "viem";
import { base } from "viem/chains";
import { checkedSwapRequest, minimumDelivery, swapApproval } from "../lib/checked-swap.ts";

const web = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(web, "../contracts");
const cache = resolve(web, ".cache");
const out = resolve(cache, "forge-out");
const broadcast = resolve(cache, "broadcast");
const actor = "0x00000000000000000000000000000000000a11ce";
const manager = "0x498581fF718922c3f8e6A244956aF099B2652b2b";
const hook = "0x0000000000000000000000000000000000010044";
const gasPrice = 1_000_000_000n;
const forgePaths = ["--root", root, "--out", out, "--cache-path", resolve(cache, "forge-cache")];

async function forkUrl() {
  if (process.env.BASE_RPC_URL) return process.env.BASE_RPC_URL;
  const stream = createReadStream(resolve(web, "../.env"), { encoding: "utf8" });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (/^\s*(?:export\s+)?BASE_RPC_URL\s*=/.test(line)) {
        const url = parseEnv(line).BASE_RPC_URL;
        if (url) return url;
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  } finally {
    lines.close();
    stream.destroy();
  }
  return "https://base-rpc.publicnode.com";
}

async function startFork(t) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await promisify(socket.close.bind(socket))();

  const upstream = await forkUrl();
  const upstreamClient = createPublicClient({ chain: base, transport: http(upstream, { retryCount: 0 }) });
  const blockNumber = process.env.BASE_FORK_BLOCK ? BigInt(process.env.BASE_FORK_BLOCK) : await upstreamClient.getBlockNumber()
    .catch(() => { throw new Error("Couldn’t read the Base RPC head"); });
  const anvil = spawn("anvil", [
    "--fork-url", upstream, "--fork-block-number", String(blockNumber),
    "--chain-id", String(base.id), "--accounts", "0", "--port", String(port),
    "--fork-state-by-number", "--no-storage-caching", "--quiet",
  ], { cwd: web, stdio: ["ignore", "ignore", "pipe"] });
  const stopped = once(anvil, "close");
  t.after(async () => { anvil.kill(); await stopped; });
  let stderr = "";
  anvil.stderr.on("data", (data) => { stderr += data; });

  const url = `http://127.0.0.1:${port}`;
  const transport = http(url, { retryCount: 0, timeout: 30_000 });
  const client = createPublicClient({ chain: base, transport, pollingInterval: 250 });
  for (let attempt = 0; attempt < 180; attempt++) {
    if (anvil.exitCode !== null) break;
    if (await client.getChainId().catch(() => undefined) === base.id) {
      assert.equal(await client.getBlockNumber(), blockNumber, "Anvil starts at the selected Base block");
      return { client, wallet: createWalletClient({ account: actor, chain: base, transport }), url, blockNumber };
    }
    await setTimeout(250);
  }
  throw new Error(`Base fork did not start: ${stderr.replaceAll(upstream, "[RPC URL]").trim()}`);
}

async function forge(command, args) {
  const { stdout } = await promisify(execFile)("forge", [command, ...args, ...forgePaths], {
    cwd: web, env: { ...process.env, FOUNDRY_BROADCAST: broadcast, NO_COLOR: "1" },
  });
  return stdout;
}

async function artifact(source, name) {
  return JSON.parse(await readFile(resolve(out, source, `${name}.json`), "utf8"));
}

test("CheckedSwap enforces the take limit on an Anvil fork of Base", { timeout: 240_000 }, async (t) => {
  await mkdir(cache, { recursive: true });
  const { client, wallet, url, blockNumber } = await startFork(t);
  assert.ok(await client.getCode({ address: manager }), "Base PoolManager bytecode is present");
  console.log(`Anvil fork chain ID ${base.id}, Base block ${blockNumber}`);

  await client.request({ method: "anvil_setBalance", params: [actor, "0x56bc75e2d63100000"] });
  await client.request({ method: "anvil_impersonateAccount", params: [actor] });
  console.log((await forge("script", [resolve(root, "script/Deploy.s.sol") + ":Deploy", "--rpc-url", url, "--broadcast", "--slow", "--unlocked", "--sender", actor, "--legacy", "--with-gas-price", String(gasPrice)])).trim());
  const { transactions } = JSON.parse(await readFile(resolve(broadcast, "Deploy.s.sol/8453/run-latest.json"), "utf8"));
  const deployed = (name) => transactions.find(({ contractName }) => contractName === name).contractAddress;
  const checkedSwap = deployed("CheckedSwap");

  await forge("build", ["test/ProbeFork.t.sol"]);
  async function deploy(source, name, args = []) {
    const { abi, bytecode } = await artifact(source, name);
    const hash = await wallet.deployContract({ abi, bytecode: bytecode.object, args, gasPrice });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success", `${name} fixture deploys`);
    return { abi, address: receipt.contractAddress };
  }
  async function write(request) {
    const receipt = await client.waitForTransactionReceipt({ hash: await wallet.writeContract({ ...request, gasPrice }) });
    assert.equal(receipt.status, "success", `${request.functionName} succeeds`);
    return receipt.transactionHash;
  }

  const locker = await deploy("CoreSimTestUtils.sol", "SwapLocker", [manager]);
  const a = await deploy("CoreSimTestUtils.sol", "TestToken");
  const b = await deploy("CoreSimTestUtils.sol", "TestToken");
  const [input, output] = BigInt(a.address) < BigInt(b.address) ? [a, b] : [b, a];
  const mockHook = await deploy("ProbeFork.t.sol", "MockAfterSwap", [deployed("ProbeVerifier"), 100, false, false, false]);
  await client.request({ method: "anvil_setCode", params: [hook, await client.getCode({ address: mockHook.address })] });
  const key = { currency0: input.address, currency1: output.address, fee: 500, tickSpacing: 10, hooks: hook };
  const { abi: managerAbi } = await artifact("PoolManager.sol", "PoolManager").catch(() => artifact("IPoolManager.sol", "IPoolManager"));
  await write({ address: manager, abi: managerAbi, functionName: "initialize", args: [key, 1n << 96n] });
  await write({ ...locker, functionName: "addPositions", args: [key, [
    { tickLower: -1_000, tickUpper: 1_000, liquidityDelta: 10n ** 24n, salt: zeroHash },
  ]] });

  const amountIn = parseEther("1");
  await write({ ...input, functionName: "mint", args: [actor, 2n * amountIn] });
  const swap = { key, zeroForOne: true, amountIn, limit: 150, minOut: 0n };
  const approval = swapApproval(swap, checkedSwap, actor);
  assert.equal(await client.readContract(approval.allowance), 0n, "initial allowance requires an approval");
  const approvalHash = await write(approval.approve);
  assert.equal(await client.readContract(approval.allowance), amountIn, "approval grants exactly the input");
  console.log(`ERC-20 approval confirmed: ${approvalHash}`);

  const lens = { address: deployed("CoreSimLens"), abi: (await artifact("CoreSimLens.sol", "CoreSimLens")).abi };
  const coreOut = async () => (await client.readContract({
    ...lens, functionName: "simulate", args: [key, true, -amountIn, 4_295_128_740n],
  })).amount1;
  const balance = (address) => client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [actor] });
  const before = await coreOut();
  const accepted = checkedSwapRequest(checkedSwap, swap);
  const simulation = await client.simulateContract({ ...accepted, account: actor });
  const explicitMinimum = simulation.result + 1n;
  assert.equal(minimumDelivery(before, swap.limit, explicitMinimum), explicitMinimum, "the higher explicit minimum overrides the take threshold");
  await assert.rejects(client.simulateContract({
    ...checkedSwapRequest(checkedSwap, { ...swap, minOut: explicitMinimum }), account: actor,
  }), (error) => {
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    return revert?.data?.errorName === "InsufficientOutput" && revert.data.args[1] === explicitMinimum;
  }, "the contract enforces the explicit minimum above the take threshold");
  const successfulHash = await write(accepted);
  assert.equal(await balance(output.address), simulation.result, "success transfers the simulated output");
  assert.ok(simulation.result >= minimumDelivery(before, swap.limit, 0n), "delivery satisfies the 150 bps threshold");
  assert.ok(simulation.result < before, "the hooked output is lower than the exact hookless output");
  console.log(`150 bps confirmed: core=${before} delivered=${simulation.result} required=${minimumDelivery(before, swap.limit, 0n)} hash=${successfulHash}`);

  const strict = { ...swap, limit: 50 };
  const secondApproval = swapApproval(strict, checkedSwap, actor);
  assert.equal(await client.readContract(secondApproval.allowance), 0n, "the first swap consumed the exact approval");
  await write(secondApproval.approve);
  const rejected = checkedSwapRequest(checkedSwap, strict);
  const strictRequired = minimumDelivery(await coreOut(), strict.limit, 0n);
  let attemptedDelivery;
  await assert.rejects(client.simulateContract({ ...rejected, account: actor }), (error) => {
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    assert.equal(revert?.data?.errorName, "InsufficientOutput", "50 bps reverts for insufficient output");
    const [delivered, required] = revert.data.args;
    assert.equal(required, strictRequired, "the on-chain revert threshold equals the web calculation");
    assert.ok(delivered < required, "the hook delivered below the strict limit");
    attemptedDelivery = delivered;
    return true;
  });
  const hash = await wallet.writeContract({ ...rejected, gas: 1_500_000n, gasPrice });
  const receipt = await client.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "reverted", "the strict swap mined with a reverted receipt");
  assert.equal(await balance(output.address), simulation.result, "revert transfers no additional output");
  assert.equal(await balance(input.address), amountIn, "revert returns the attempted swap input");
  console.log(`50 bps reverted (InsufficientOutput): delivered=${attemptedDelivery} required=${strictRequired} hash=${hash}`);

  const native = { ...swap, key: { ...key, currency0: zeroAddress } };
  assert.equal(swapApproval(native, checkedSwap, actor), null, "ETH needs no approval");
  assert.equal(checkedSwapRequest(checkedSwap, native).value, amountIn, "ETH exact input is carried in msg.value");
});
