import { encodeAbiParameters, erc20Abi, getAddress, isAddress, keccak256, parseAbi, zeroAddress, type Address } from "viem";
import { baseReader, type BaseClient } from "@/lib/chain";
import { checkedSwapAbi, inputCurrency, maxAmountIn, outputCurrency, parsePoolKey, parseTokenAmount } from "@/lib/checked-swap";
import { simulateCore } from "@/lib/coresim";
import { poolKeyParameters, type PoolKey } from "@/lib/pool-manager";

const quoter = "0x0d5e0f971ed27fbff6c2837bf31316121532048d";
const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);

const verifierAbi = parseAbi([
  "struct Verdict { address hook; bytes32 poolId; uint64 blockNumber; uint32 probeId; bool zeroForOne; uint128 amountIn; uint128 quoterOut; uint128 routerOut; uint128 freshOut; uint128 actualOut; uint128 coreOut; int256 takeVsCore; uint16 takeBps; uint8 flags; }",
  "function latest(address hook) view returns (Verdict)",
  "function pathFailures(uint32 probeId) view returns (uint8)",
]);

const senderPathFailures = 2 | 4;
const freshPathRefused = 4;

function configuredAddress(value: string | undefined) {
  return value && isAddress(value, { strict: false }) && value.toLowerCase() !== zeroAddress ? getAddress(value) : null;
}

async function readVerdict(client: BaseClient, key: PoolKey, zeroForOne: boolean, blockNumber: bigint) {
  const hook = key.hooks;
  if (hook === zeroAddress) return "clear";
  try {
    const checkedSwap = configuredAddress(process.env.NEXT_PUBLIC_CHECKED_SWAP_ADDRESS);
    const address = checkedSwap
      ? await client.readContract({ address: checkedSwap, abi: checkedSwapAbi, functionName: "verifier", blockNumber })
      : configuredAddress(process.env.PROBE_VERIFIER_ADDRESS);
    if (!address) return "unavailable";
    const verdict = await client.readContract({ address, abi: verifierAbi, functionName: "latest", args: [hook], blockNumber });
    if ((verdict.flags & 1) === 0) return "clear";
    // Mirrors CheckedSwap._checkVerdict: a fresh-only refusal on this pool and direction falls back to UniversalRouter.
    const failures = await client.readContract({ address, abi: verifierAbi, functionName: "pathFailures", args: [verdict.probeId], blockNumber });
    const samePool = verdict.poolId === keccak256(encodeAbiParameters(poolKeyParameters, [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
    return samePool && verdict.zeroForOne === zeroForOne && (failures & senderPathFailures) === freshPathRefused ? "router-only" : "flagged";
  } catch {
    return "unavailable";
  }
}

async function readToken(client: BaseClient, address: Address, blockNumber: bigint) {
  if (address === zeroAddress) return { decimals: 18, symbol: "ETH" };
  const [decimals, symbol] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "decimals", blockNumber }).catch(() => null),
    client.readContract({ address, abi: erc20Abi, functionName: "symbol", blockNumber }).catch(() => null),
  ]);
  return { decimals, symbol: symbol?.slice(0, 24) || null };
}

export type SwapPreview = {
  blockNumber: string;
  input: Awaited<ReturnType<typeof readToken>>;
  output: Awaited<ReturnType<typeof readToken>>;
  amountIn: string | null;
  coreOutput: string | null;
  quotedOutput: string | null;
  verdict: Awaited<ReturnType<typeof readVerdict>>;
};

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const key = parsePoolKey({
    currency0: params.get("currency0") ?? "", currency1: params.get("currency1") ?? "",
    fee: params.get("fee") ?? "", tickSpacing: params.get("tickSpacing") ?? "", hooks: params.get("hooks") ?? "",
  });
  const direction = params.get("zeroForOne");
  const amount = params.get("amount") ?? "";
  if (!key || (direction !== "true" && direction !== "false") || amount.length > 300) {
    return Response.json({ error: "Invalid pool or swap input" }, { status: 400 });
  }
  const zeroForOne = direction === "true";

  try {
    const client = await baseReader();
    const blockNumber = await client.getBlockNumber();
    const [input, output, verdict] = await Promise.all([
      readToken(client, inputCurrency(key, zeroForOne), blockNumber),
      readToken(client, outputCurrency(key, zeroForOne), blockNumber),
      readVerdict(client, key, zeroForOne, blockNumber),
    ]);
    const amountIn = input.decimals === null ? null : parseTokenAmount(amount, input.decimals, maxAmountIn);
    const [core, quote] = amountIn ? await Promise.all([
      simulateCore(client, key, zeroForOne, amountIn, blockNumber).catch(() => null),
      client.simulateContract({
        address: quoter, abi: quoterAbi, functionName: "quoteExactInputSingle",
        args: [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: "0x" }],
        blockNumber,
      }).catch(() => null),
    ]) : [null, null];

    return Response.json({
      blockNumber: blockNumber.toString(),
      input, output, amountIn: amountIn?.toString() ?? null,
      coreOutput: core?.coreOutput.toString() ?? null,
      quotedOutput: quote?.result[0].toString() ?? null,
      verdict,
    } satisfies SwapPreview);
  } catch {
    return Response.json({ error: "Base preview is temporarily unavailable" }, { status: 503 });
  }
}
