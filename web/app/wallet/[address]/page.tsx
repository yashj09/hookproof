import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Database, Wallet } from "lucide-react";
import { formatUnits, getAddress, isAddress, type Address } from "viem";
import { CopyHex } from "@/components/copy-hex";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { numberFormat } from "@/lib/format";
import { readWallet, tokenAmount, type WalletWindow } from "@/lib/wallet";
import WalletSkeleton from "./wallet-skeleton";

export const metadata = { title: "Wallet swaps" };
export const dynamic = "force-dynamic";

type WalletSwap = Extract<Awaited<ReturnType<typeof readWallet>>, { status: "ready" }>["swaps"][number];

const takeLabels = {
  native: "Native ETH leg, not scored",
  "multi-hop": "Multi-hop, not scored",
  pending: "Pending",
  unavailable: "Unavailable",
};

const windows = [
  { hours: 6, label: "6 hours" },
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
] as const;

function Replay({ swap }: { swap: WalletSwap }) {
  const { take, earlierSwap, walletLegs } = swap;
  const inputToken = walletLegs?.zeroForOne ? swap.token0 : swap.token1;
  const outputToken = walletLegs?.zeroForOne ? swap.token1 : swap.token0;
  return (
    <div className="flex flex-col items-start gap-1">
      {walletLegs && (
        <div>Paid {tokenAmount(walletLegs.netInput, inputToken)} and received {tokenAmount(walletLegs.actualOutput, outputToken)}</div>
      )}
      {take.status === "simulated" ? (
        <>
          <div>
            An exact hookless re-run of the pool at block {numberFormat.format(swap.blockNumber - 1n)} gives {tokenAmount(take.coreOutput, outputToken)}.
          </div>
          <div className="text-xs text-muted-foreground">
            Gap {take.outputGap > 0n ? "+" : ""}{tokenAmount(take.outputGap, outputToken)} ({formatUnits(take.takeBps, 2)}%)
          </div>
        </>
      ) : <Badge variant="secondary">{takeLabels[take.status]}</Badge>}
      {walletLegs && earlierSwap && <Badge variant="outline" title="An earlier swap hit this pool in the same block">Approximate</Badge>}
      {walletLegs && earlierSwap === null && <div className="text-xs text-muted-foreground">Block order unavailable</div>}
    </div>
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
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Check another wallet
      </Link>
      <h1 className="text-4xl font-semibold tracking-tight">Wallet swaps</h1>
      <div className="mt-3">
        <CopyHex label="wallet address" value={wallet} href={`https://basescan.org/address/${wallet}`} />
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">Scan window</p>
        <nav aria-label="Scan window" className="flex gap-2">
          {windows.map((option) => (
            <Button asChild key={option.hours} variant={option === window ? "default" : "outline"}>
              <Link href={`/wallet/${wallet}?hours=${option.hours}`} aria-current={option === window ? "true" : undefined} prefetch={false}>
                {option.label}
              </Link>
            </Button>
          ))}
        </nav>
      </div>

      <Suspense key={`${wallet}:${window.hours}`} fallback={<WalletSkeleton windowLabel={window.label} />}>
        <WalletResults wallet={wallet} hours={window.hours} />
      </Suspense>
    </div>
  );
}

async function WalletResults({ wallet, hours }: { wallet: Address; hours: WalletWindow }) {
  const result = await readWallet(wallet, hours);
  return (
    <div className="mt-8 flex flex-col gap-4">
      {result.status === "unavailable" && (
        <Alert variant="destructive">
          <Database aria-hidden="true" />
          <AlertTitle>Couldn’t load swaps</AlertTitle>
          <AlertDescription>The Base provider could not complete this lookup. Try again in a moment.</AlertDescription>
        </Alert>
      )}
      {result.status === "ready" && (
        <>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Scanned ERC-20 transfers to and from this wallet in Base blocks {numberFormat.format(result.fromBlock)}–{numberFormat.format(result.toBlock)}.
            CoreSim compares the wallet’s net output with a hookless replay using its net input and the previous block’s pool state.
            Router fees, if any, are included in the gap.
          </p>
          {result.swaps.length === 0 ? (
            <Card>
              <CardContent>
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon"><Wallet aria-hidden="true" /></EmptyMedia>
                    <EmptyTitle>No hooked swaps found</EmptyTitle>
                    <EmptyDescription>None of the checked transactions emitted a swap through a hooked Uniswap v4 pool.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </CardContent>
            </Card>
          ) : (
            <Card className="py-1">
              <CardContent className="flex flex-col gap-2 px-0">
                <p id="wallet-scroll" className="px-4 pt-2 text-sm text-muted-foreground lg:sr-only">Scroll the table sideways for CoreSim measurements and transaction links.</p>
                <Table aria-label="Hooked wallet swaps" scrollDescriptionId="wallet-scroll" className="min-w-[48rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="pl-4">Pool / hook</TableHead>
                      <TableHead scope="col">PoolManager amounts</TableHead>
                      <TableHead scope="col">CoreSim take</TableHead>
                      <TableHead scope="col">Transaction</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.swaps.map((swap) => (
                      <TableRow key={`${swap.transactionHash}:${swap.logIndex}`}>
                        <TableCell className="pl-4">
                          <div className="flex flex-col items-start gap-1">
                            <CopyHex label="pool ID" value={swap.poolId} />
                            <CopyHex label="hook address" value={swap.key.hooks} href={`/hook/${swap.key.hooks}`} />
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums whitespace-normal wrap-anywhere">
                          {([[swap.amount0, swap.token0], [swap.amount1, swap.token1]] as const).map(
                            ([amount, token]) => (
                              <div key={token.address} title={token.address}>
                                {amount > 0n ? "+" : ""}{tokenAmount(amount, token)}
                                {!token.symbol && <div><CopyHex label="token address" value={token.address} /></div>}
                              </div>
                            ),
                          )}
                        </TableCell>
                        <TableCell className="min-w-64 whitespace-normal wrap-anywhere"><Replay swap={swap} /></TableCell>
                        <TableCell>
                          <CopyHex label="swap transaction" value={swap.transactionHash} href={`https://basescan.org/tx/${swap.transactionHash}`} />
                          <div className="mt-1 text-xs text-muted-foreground">Block {numberFormat.format(swap.blockNumber)}</div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
