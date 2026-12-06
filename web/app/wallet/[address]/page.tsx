import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAddress, isAddress, type Address } from "viem";
import { Amount, Cost, matches, type Token } from "@/components/receipt";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { numberFormat, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import { readWallet, type WalletWindow } from "@/lib/wallet";
import WalletScanning from "./wallet-skeleton";

export const metadata = { title: "Wallet swaps" };
export const dynamic = "force-dynamic";

type WalletSwap = Extract<Awaited<ReturnType<typeof readWallet>>, { status: "ready" }>["swaps"][number];

const unscored = {
  native: "One side is native ETH, which this scan cannot follow back to the wallet.",
  "multi-hop": "The transaction went through more than one pool, so this hop’s share of the result is unclear.",
  pending: "The re-run without the hook is not available on this deployment.",
  unavailable: "The re-run without the hook failed at this block.",
};

const windows = [
  { hours: 6, label: "6 hours" },
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
] as const;

const pairName = (swap: WalletSwap) =>
  [swap.token0, swap.token1].map((token) => token.symbol ?? shortAddress(token.address)).join(" / ");

function Swap({ swap, index }: { swap: WalletSwap; index: number }) {
  const { take, earlierSwap, walletLegs } = swap;
  const zeroForOne = walletLegs?.zeroForOne ?? swap.amount0 < 0n;
  const input: Token = zeroForOne ? swap.token0 : swap.token1;
  const output: Token = zeroForOne ? swap.token1 : swap.token0;
  const paid = walletLegs?.netInput ?? (zeroForOne ? -swap.amount0 : -swap.amount1);
  const received = walletLegs?.actualOutput ?? (zeroForOne ? swap.amount1 : swap.amount0);
  const scored = take.status === "simulated";

  return (
    <li style={{ "--i": index } as React.CSSProperties} className="grid gap-x-10 gap-y-3 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg tracking-normal">
          <Link href={`/hook/${swap.key.hooks}#pool-${swap.poolId}`} className="link wrap-anywhere">{pairName(swap)}</Link>
        </h3>
        <p className="text-ink-soft">
          Paid <Amount raw={paid} token={input} />, received <Amount raw={received} token={output} />
        </p>
        <p className="text-sm text-muted-foreground">
          Block <span className="measured">{numberFormat.format(swap.blockNumber)}</span>,{" "}
          <a href={`https://basescan.org/tx/${swap.transactionHash}`} className="link">transaction on BaseScan</a>
        </p>
      </div>
      {scored ? (
        <div className="flex flex-col gap-1">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <Cost bps={Number(take.takeBps)} className="reading text-3xl" />
            <span className="text-sm text-muted-foreground">hook cost</span>
            {earlierSwap && <Badge variant="outline" title="Another swap hit this pool earlier in the same block, so the pool state used for the re-run is slightly stale">Approximate</Badge>}
          </p>
          <p className="text-sm text-muted-foreground">
            The re-run without the hook returns <Amount raw={take.coreOutput} token={output} className="text-foreground" />
            {!matches(Number(take.takeBps)) && take.outputGap > 0n && <>, <Amount raw={take.outputGap} token={output} className="text-loss" /> more than you received</>}.
            {earlierSwap === null && " Block order could not be checked."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <Badge variant="secondary">Not scored</Badge>
          <p className="max-w-md text-sm text-muted-foreground">{unscored[take.status]}</p>
        </div>
      )}
    </li>
  );
}

async function WalletResults({ wallet, hours, windowLabel }: { wallet: Address; hours: WalletWindow; windowLabel: string }) {
  const result = await readWallet(wallet, hours);
  if (result.status === "unavailable") {
    return (
      <>
        <h1 className="text-3xl sm:text-4xl">The scan did not finish</h1>
        <Alert variant="destructive">
          <AlertTitle>Couldn’t load swaps</AlertTitle>
          <AlertDescription>The Base RPC could not complete this lookup. Reload, or pick a shorter window.</AlertDescription>
        </Alert>
      </>
    );
  }

  const { swaps } = result;
  const scored = swaps.flatMap((swap) => swap.take.status === "simulated" ? [{ swap, take: swap.take }] : []);
  // Hook cost is paid in each swap's output token, so the total is kept per token.
  const totals = new Map<string, { token: Token; raw: bigint }>();
  for (const { swap, take } of scored) {
    const token = swap.walletLegs?.zeroForOne ? swap.token1 : swap.token0;
    const entry = totals.get(token.address) ?? { token, raw: 0n };
    totals.set(token.address, { token, raw: entry.raw + take.outputGap });
  }
  const count = (n: number, noun: string) => `${numberFormat.format(n)} ${noun}${n === 1 ? "" : "s"}`;

  return (
    <>
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl text-pretty sm:text-5xl">
          {swaps.length === 0
            ? `No swaps through hooked pools in the last ${windowLabel}.`
            : `${count(swaps.length, "swap")} through hooked pools, ${scored.length} scored.`}
        </h1>
        {scored.length > 0 && (
          <p className="text-lg text-ink-soft">
            Total hook cost:{" "}
            {[...totals.values()].map(({ token, raw }, index) => (
              <span key={index}>
                {index > 0 && " and "}
                <Amount raw={raw} token={token} className={cn("text-xl", raw > 0n ? "text-loss" : "text-match")} />
              </span>
            ))}
          </p>
        )}
      </div>
      {swaps.length > 0 && (
        <ol className="stagger divide-y border-y">
          {swaps.map((swap, index) => (
            <Swap key={`${swap.transactionHash}:${swap.logIndex}`} swap={swap} index={index} />
          ))}
        </ol>
      )}
      <p className="max-w-3xl text-sm text-muted-foreground">
        Scanned token transfers in Base blocks <span className="measured">{numberFormat.format(result.fromBlock)}</span> to{" "}
        <span className="measured">{numberFormat.format(result.toBlock)}</span>. Each scored swap is compared with a re-run of the wallet’s own input
        against the pool as it stood one block earlier. Router fees, if any, count towards the hook cost.
      </p>
    </>
  );
}

export default async function WalletPage({ params, searchParams }: {
  params: Promise<{ address: string }>;
  searchParams: Promise<{ hours?: string | string[] }>;
}) {
  const [{ address }, { hours }] = await Promise.all([params, searchParams]);
  if (!isAddress(address)) notFound();
  const wallet = getAddress(address);
  const window = windows.find((option) => String(option.hours) === hours) ?? windows[0];

  return (
    <div className="page flex flex-col gap-8 py-10 sm:py-14">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <p className="text-sm text-muted-foreground">
          Wallet <a href={`https://basescan.org/address/${wallet}`} className="link measured text-foreground wrap-anywhere">{wallet}</a> on Base mainnet
        </p>
        <nav aria-label="Scan window" className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Last</span>
          {windows.map((option) => (
            <Button asChild key={option.hours} size="sm" variant={option === window ? "secondary" : "ghost"}
              className={cn(option === window && "border-rule-strong")}>
              <Link href={`/wallet/${wallet}?hours=${option.hours}`} aria-current={option === window ? "true" : undefined} prefetch={false}>
                {option.label}
              </Link>
            </Button>
          ))}
        </nav>
      </div>
      <Suspense key={`${wallet}:${window.hours}`} fallback={<WalletScanning windowLabel={window.label} />}>
        <WalletResults wallet={wallet} hours={window.hours} windowLabel={window.label} />
      </Suspense>
      <Link href="/" className="link self-start text-sm text-muted-foreground">Check another wallet</Link>
    </div>
  );
}
