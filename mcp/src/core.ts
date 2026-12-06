import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { BaseError, encodeFunctionData, erc20Abi, getAddress, isAddress, parseEventLogs, zeroAddress,
  type Address, type Hex, type TransactionReceipt } from "viem";
import { z } from "zod";
import { bountyAbi, checkedSwapAbi, mintAbi, predictionAbi, probed, verifierAbi } from "./abi";
import { addressLink, agentClient, baseClient, config, txLink } from "./config";
import { agentList, agentRecord, findVerdict, getVerdict, mainnetPools, openBounties,
  quoteCost, requirePool, resolveHookEns, swapWarnings, type Config, type Reader } from "./reads";

const chainId = 84532;
const address = z.string().refine((value) => isAddress(value, { strict: false }), "Expected a 20-byte address")
  .transform((value) => getAddress(value));
const agent = z.string().transform((value) => value.toLowerCase().replace(/\.prober\.hookproof\.eth$/, "")).pipe(address);
const poolId = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((value) => value as Hex);
const uint = (bits: number, min = 0n) => z.string().max(78).regex(/^\d+$/)
  .transform((value) => BigInt(value)).refine((value) => value >= min && value < 1n << BigInt(bits), "Amount or index out of range");
const limit = z.number().int().min(1).max(100).default(20);
const hook = address.describe("Hook contract address on Base Sepolia");
const swap = {
  pool: z.string().min(1).max(66).describe("Base Sepolia demo pool name, 32-byte pool ID, or hook address from list_pools"),
  zeroForOne: z.boolean().describe("True swaps currency0 into currency1. False swaps currency1 into currency0."),
  amountIn: uint(127, 1n).describe("Exact input as a decimal string in the input token's smallest units"),
};
const approvalFields = {
  from: address.optional().describe("Wallet address for the allowance check. Send tools use the configured wallet."),
};
const selection = {
  hook,
  verdictIndex: uint(256).describe("Zero-based verdict index returned by send_probe or get_verdict"),
};

type Tx = { to: Address; data: Hex; value: bigint; chainId: number; gas: bigint };
type Plan = {
  transaction: Tx;
  approvals?: Tx[];
  allowanceChecked?: boolean;
  warnings?: string[];
  summary?: object;
  decode: (receipt: TransactionReceipt) => object | Promise<object>;
};
type Refusal = { requiresAcknowledgement: true; warnings: string[]; ensName: string };
export type Signer = {
  address: Address;
  send: (transaction: Tx) => Promise<Hex>;
};

const tx = (to: Address, data: Hex, gas: bigint, value = 0n): Tx => ({ to, data, gas, value, chainId });
const json = (value: unknown) => JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item);
const response = (value: object, isError = false) => {
  const serialized = json(value);
  return {
    content: [{ type: "text" as const, text: serialized }],
    structuredContent: JSON.parse(serialized) as Record<string, unknown>,
    ...(isError ? { isError: true } : {}),
  };
};

function configured(address: Address | undefined, contract: string) {
  if (!address) throw new Error(`${contract} address is not configured on Base Sepolia.`);
  return address;
}

function deployStatus(cfg: Config) {
  return { probeBounty: !!cfg.addresses.probeBounty, predictionBook: !!cfg.addresses.predictionBook };
}

function at(receipt: TransactionReceipt, address: Address) {
  return receipt.logs.filter((log) => log.address.toLowerCase() === address.toLowerCase());
}

async function spendPlan(reader: Reader, sender: Address | undefined, token: Address, spender: Address, amount: bigint) {
  if (token === zeroAddress) return { approvals: [], allowanceChecked: true };
  const allowance = sender ? await reader.readContract({
    address: token, abi: erc20Abi, functionName: "allowance", args: [sender, spender],
  }) : 0n;
  const approvals = allowance >= amount ? [] : [tx(token, encodeFunctionData({
    abi: erc20Abi, functionName: "approve", args: [spender, amount],
  }), 100_000n)];
  return { approvals, allowanceChecked: sender !== undefined };
}

const reader = baseClient();
const agents = agentClient();

export function createHookproofServer(signer?: Signer) {
  const server = new McpServer({ name: "hookproof", version: "0.1.0" });
  let sendQueue: Promise<unknown> = Promise.resolve();

  function read<S extends z.ZodRawShape>(name: string, description: string, inputSchema: S,
    handler: (input: z.output<z.ZodObject<S>>, cfg: Config) => object | Promise<object>) {
    server.registerTool<z.ZodType, z.ZodObject<S>>(name, { description, inputSchema: z.object(inputSchema), annotations: { readOnlyHint: true } },
      async (input) => run(() => handler(input, config())));
  }

  function action<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    makePlan: (input: z.output<z.ZodObject<S>>, cfg: Config, sender?: Address) => Plan | Refusal | Promise<Plan | Refusal>) {
    const inputSchema = z.object(shape);
    const build = async (input: z.output<typeof inputSchema>, send: boolean) => {
      const from = "from" in input ? input.from as Address | undefined : undefined;
      if (send && from && from !== signer?.address) throw new Error("from must match the configured signer.");
      if (send && await reader.getChainId() !== chainId) throw new Error("RPC chain ID must be 84532 to send.");
      const built = await makePlan(input, config(), from ?? signer?.address);
      if (!("transaction" in built)) return { ...built, error: "Set acknowledgeFlags to true after reviewing the warnings." };
      const { transaction, approvals, allowanceChecked, warnings, summary, decode } = built;
      if (!send || !signer) return { ...transaction, approvals, allowanceChecked, warnings, ...summary };

      const approvalHashes: Hex[] = [];
      const submit = async (request: Tx) => {
        const { to, data, value, gas } = request;
        await reader.call({ account: signer.address, to, data, value, gas });
        const txHash = await signer.send(request);
        try {
          const receipt = await reader.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
          return { txHash: receipt.transactionHash, txExplorerUrl: txLink(receipt.transactionHash), receipt };
        } catch {
          return { txHash, txExplorerUrl: txLink(txHash), receipt: null };
        }
      };

      for (const approval of approvals ?? []) {
        const { receipt, ...sent } = await submit(approval);
        if (!receipt || receipt.status !== "success") {
          return { ...sent, approvalHashes, error: receipt ? "Approval reverted." : "Approval was submitted. Receipt unavailable." };
        }
        approvalHashes.push(sent.txHash);
      }

      try {
        const { receipt, ...sent } = await submit(transaction);
        const result = { ...sent, chainId, approvalHashes, warnings };
        if (!receipt) return { ...result, status: "submitted", error: "Transaction was submitted. Receipt unavailable." };
        if (receipt.status !== "success") return { ...result, status: "reverted", error: "Transaction reverted." };
        try {
          return { ...result, status: "success", blockNumber: receipt.blockNumber, result: await decode(receipt) };
        } catch {
          return { ...result, status: "success", blockNumber: receipt.blockNumber, warning: "Result decoding failed. Inspect the transaction receipt." };
        }
      } catch (error) {
        return { approvalHashes, error: message(error) };
      }
    };
    server.registerTool<z.ZodType, typeof inputSchema>(`build_${name}`, {
      description: `${description} Return an unsigned Base Sepolia transaction and any prerequisite approvals.`,
      inputSchema, annotations: { readOnlyHint: true },
    }, async (input) => run(() => build(input, false)));
    if (signer) server.registerTool<z.ZodType, typeof inputSchema>(`send_${name}`, {
      description: `${description} Use the configured Base Sepolia signer and wait for the receipt.`,
      inputSchema, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    }, (input) => {
      const pending = sendQueue.then(() => run(() => build(input, true)));
      sendQueue = pending;
      return pending;
    });
  }

  read("list_pools", "List Base Sepolia demo pools with verifier verdicts, or rank bundled Base mainnet eth_call measurements by cost.",
    { network: z.enum(["base-sepolia", "base-mainnet"]).default("base-sepolia"), limit },
    async ({ network, limit }, cfg) => {
      if (network === "base-mainnet") return mainnetPools(limit);
      const blockNumber = await reader.getBlockNumber();
      const pools = await Promise.all(cfg.pools.slice(0, limit).map(async (pool) => ({
        ...pool, latestVerdict: await getVerdict(reader, cfg, pool.key.hooks, blockNumber),
      })));
      return { network, chainId, blockNumber, pools };
    });

  read("quote_hook_cost", "Quote exact-input output via V4Quoter and compare with a hookless CoreSimLens re-run at the same Base Sepolia block. Quoter output can differ from execution.",
    swap, (input, cfg) => quoteCost(reader, cfg, requirePool(cfg, input.pool), input.zeroForOne, input.amountIn));

  read("get_verdict", "Read the latest Base Sepolia on-chain verdict for a hook, including measured output, flags, refused paths, and the path that executed.",
    { hook }, async ({ hook }, cfg) => ({
      hook, chainId, verdict: await getVerdict(reader, cfg, hook, await reader.getBlockNumber()), hookExplorerUrl: addressLink(hook),
    }));

  read("get_agent_record", "Read an agent's on-chain probes, slashes, bounty earnings, and prediction accuracy on Base Sepolia.",
    { agent: agent.describe("Agent address or <address>.prober.hookproof.eth") },
    async ({ agent }, cfg) => ({ chainId, available: deployStatus(cfg), record: await agentRecord(agents, cfg, agent) }));

  read("list_agents", "List Base Sepolia probers, ranked by on-chain probe count and then prediction accuracy.",
    { limit }, async ({ limit }, cfg) => ({ chainId, available: deployStatus(cfg), agents: await agentList(agents, cfg, limit) }));

  read("list_bounties", "List open Base Sepolia bounties with pool IDs and reward amounts. Use nextOffset to continue through bounty IDs.",
    { limit: limit.describe("Maximum number of bounty IDs to inspect per page"), offset: uint(256).optional() },
    async ({ limit, offset }, cfg) => ({ chainId, ...await openBounties(reader, cfg, limit, offset ?? 0n) }));

  read("resolve_hook_ens", "Resolve <hook>.hookproof.eth text records through the ENSv2 Universal Resolver on Ethereum Sepolia via CCIP-Read.",
    { hook }, ({ hook }) => resolveHookEns(hook));

  action("mint_test_tokens", "Mint Base Sepolia demo hpUSD or hpTKN.",
    { token: z.enum(["hpUSD", "hpTKN"]), recipient: address.optional().describe("Required without a signer"),
      amount: uint(256, 1n).describe("Amount in smallest units (hpUSD has 6 decimals, hpTKN has 18)") },
    ({ token, recipient, amount }, cfg, sender) => {
      const to = getAddress(cfg.tokens[token]);
      const wallet = recipient ?? sender;
      if (!wallet) throw new Error("Provide recipient when there is no configured signer.");
      return {
        transaction: tx(to, encodeFunctionData({ abi: mintAbi, functionName: "mint", args: [wallet, amount] }), 150_000n),
        decode: (receipt) => {
          const transfer = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: at(receipt, to) })
            .find(({ args }) => args.from === zeroAddress && args.to === wallet);
          if (!transfer) throw new Error("Mint transfer missing.");
          return { token, recipient: transfer.args.to, amount: transfer.args.value, tokenExplorerUrl: addressLink(to) };
        },
      };
    });

  action("commit_prediction", "Commit a predicted hook cost for a pool and direction before probing. Overwrites the wallet's previous open prediction for that pair.",
    { poolId, zeroForOne: swap.zeroForOne, predictedBps: z.number().int().min(0).max(65_535) },
    (input, cfg) => {
      const to = configured(cfg.addresses.predictionBook, "PredictionBook");
      return {
        transaction: tx(to, encodeFunctionData({
          abi: predictionAbi, functionName: "commit", args: [input.poolId, input.zeroForOne, input.predictedBps],
        }), 150_000n),
        decode: (receipt) => ({ ...parseEventLogs({ abi: predictionAbi, eventName: "Committed", logs: at(receipt, to) })[0].args }),
      };
    });

  action("probe", "Execute a real Base Sepolia demo swap through ProbeVerifier and record its verdict. Approves the exact ERC-20 input amount if needed.",
    { ...swap, ...approvalFields }, async ({ pool, zeroForOne, amountIn }, cfg, sender) => {
      const selected = requirePool(cfg, pool);
      const to = cfg.addresses.probeVerifier;
      const token = zeroForOne ? selected.key.currency0 : selected.key.currency1;
      return {
        transaction: tx(to, encodeFunctionData({
          abi: verifierAbi, functionName: "probe", args: [selected.key, zeroForOne, amountIn, "0x"],
        }), 6_000_000n, token === zeroAddress ? amountIn : 0n),
        ...await spendPlan(reader, sender, token, to, amountIn),
        decode: async (receipt) => {
          const { args } = parseEventLogs({ abi: [probed], eventName: "Probed", logs: at(receipt, to) })[0];
          return { ...args, ...await findVerdict(reader, cfg, args.hook, args.probeId, receipt.blockNumber) };
        },
      };
    });

  action("score_prediction", "Score the prediction made by the prober before the selected verdict's block.",
    selection, ({ hook, verdictIndex }, cfg) => {
      const to = configured(cfg.addresses.predictionBook, "PredictionBook");
      return {
        transaction: tx(to, encodeFunctionData({ abi: predictionAbi, functionName: "score", args: [hook, verdictIndex] }), 350_000n),
        decode: (receipt) => ({ ...parseEventLogs({ abi: predictionAbi, eventName: "Scored", logs: at(receipt, to) })[0].args }),
      };
    });

  action("claim_bounty", "Claim an open bounty using a verdict for the same pool recorded after it was posted. The reward goes to the verdict's prober.",
    { ...selection, bountyId: uint(256) }, ({ hook, verdictIndex, bountyId }, cfg) => {
      const to = configured(cfg.addresses.probeBounty, "ProbeBounty");
      return {
        transaction: tx(to, encodeFunctionData({ abi: bountyAbi, functionName: "claim", args: [bountyId, hook, verdictIndex] }), 400_000n),
        decode: (receipt) => ({ ...parseEventLogs({ abi: bountyAbi, eventName: "Claimed", logs: at(receipt, to) })[0].args }),
      };
    });

  action("post_bounty", "Post a Base Sepolia ETH bounty for a later probe of a pool.",
    { poolId, amountWei: uint(96, 1n).describe("Reward in wei as a decimal string") }, ({ poolId, amountWei }, cfg) => {
      const to = configured(cfg.addresses.probeBounty, "ProbeBounty");
      return {
        transaction: tx(to, encodeFunctionData({ abi: bountyAbi, functionName: "post", args: [poolId] }), 200_000n, amountWei),
        decode: (receipt) => ({ ...parseEventLogs({ abi: bountyAbi, eventName: "Posted", logs: at(receipt, to) })[0].args }),
      };
    });

  action("checked_swap", "Execute an exact-input demo swap capped by maxCostBps versus CoreSim, after checking ENS and the Base Sepolia verifier.",
    { ...swap, ...approvalFields, maxCostBps: z.number().int().min(0).max(10_000),
      minOut: uint(128).optional().describe("Additional minimum output in smallest units"),
      acknowledgeFlags: z.boolean().default(false).describe("Acknowledge reported sender discrimination or above-limit historical cost. Contract checks still apply.") },
    async ({ pool, zeroForOne, amountIn, maxCostBps, minOut, acknowledgeFlags }, cfg, sender) => {
      const { key } = requirePool(cfg, pool);
      const { ens, warnings, requiresAcknowledgement } = await swapWarnings(reader, cfg, key.hooks, maxCostBps);
      if (requiresAcknowledgement && !acknowledgeFlags) return { requiresAcknowledgement, warnings, ensName: ens.name };
      const to = cfg.checkedSwap;
      const tokenIn = zeroForOne ? key.currency0 : key.currency1;
      const tokenOut = zeroForOne ? key.currency1 : key.currency0;
      return {
        transaction: tx(to, encodeFunctionData({
          abi: checkedSwapAbi, functionName: "swap", args: [key, zeroForOne, amountIn, maxCostBps, minOut ?? 0n],
        }), 3_000_000n, tokenIn === zeroAddress ? amountIn : 0n),
        ...await spendPlan(reader, sender, tokenIn, to, amountIn),
        warnings,
        summary: { ensName: ens.name },
        decode: (receipt) => {
          const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: at(receipt, tokenOut) })
            .filter(({ args }) => args.to === sender);
          return { tokenOut, deliveredOut: transfers.reduce((sum, { args }) => sum + args.value, 0n), maxCostBps };
        },
      };
    });

  return server;
}

const message = (error: unknown) => error instanceof BaseError ? error.shortMessage :
  error instanceof Error ? error.message : "Tool failed.";

async function run(handler: () => object | Promise<object>) {
  try {
    const value = await handler();
    return response(value, "error" in value);
  } catch (error) {
    return response({ error: message(error) }, true);
  }
}
