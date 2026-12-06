import { maxAmountIn, parseTokenAmount } from "@/lib/checked-swap";
import {
  checkedSwapGate, demoPool, quoteWithHook, readDemoToken, rerunWithoutHook, testnetReader,
} from "@/lib/testnet";

export type SwapPreview = {
  blockNumber: string;
  input: { decimals: number | null; symbol: string | null };
  output: { decimals: number | null; symbol: string | null };
  amountIn: string | null;
  coreOutput: string | null;
  quotedOutput: string | null;
  verdict: "clear" | "router-only" | "refused" | "unavailable";
};

// Preview of a CheckedSwap on Base Sepolia for one of the demo pools.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const pool = demoPool(params.get("pool"));
  const direction = params.get("zeroForOne");
  const amount = params.get("amount") ?? "";
  if (!pool || (direction !== "true" && direction !== "false") || amount.length > 300) {
    return Response.json({ error: "Invalid pool or swap input" }, { status: 400 });
  }
  const zeroForOne = direction === "true";
  const { currency0, currency1 } = pool.key;

  try {
    const client = testnetReader();
    const blockNumber = await client.getBlockNumber();
    const [input, output, verdict] = await Promise.all([
      readDemoToken(client, zeroForOne ? currency0 : currency1, blockNumber),
      readDemoToken(client, zeroForOne ? currency1 : currency0, blockNumber),
      checkedSwapGate(client, pool, zeroForOne, blockNumber).catch(() => "unavailable" as const),
    ]);
    const amountIn = input.decimals === null ? null : parseTokenAmount(amount, input.decimals, maxAmountIn);
    const [coreOutput, quotedOutput] = amountIn ? await Promise.all([
      rerunWithoutHook(client, pool, zeroForOne, amountIn, blockNumber).catch(() => null),
      quoteWithHook(client, pool, zeroForOne, amountIn, blockNumber).catch(() => null),
    ]) : [null, null];

    return Response.json({
      blockNumber: blockNumber.toString(),
      input: { decimals: input.decimals, symbol: input.symbol },
      output: { decimals: output.decimals, symbol: output.symbol },
      amountIn: amountIn?.toString() ?? null,
      coreOutput: coreOutput?.toString() ?? null,
      quotedOutput: quotedOutput?.toString() ?? null,
      verdict,
    } satisfies SwapPreview);
  } catch {
    return Response.json({ error: "Base Sepolia preview is temporarily unavailable" }, { status: 503 });
  }
}
