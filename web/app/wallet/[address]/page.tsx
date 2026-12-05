import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Database, Wallet } from "lucide-react";
import { getAddress, isAddress, type Address } from "viem";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { numberFormat, shortAddress } from "@/lib/format";
import { readWallet, tokenAmount, transferLimit } from "@/lib/wallet";
import WalletSkeleton from "./wallet-skeleton";

export const metadata = { title: "Wallet swaps" };
export const dynamic = "force-dynamic";

type WalletSwap = Extract<Awaited<ReturnType<typeof readWallet>>, { status: "ready" }>["swaps"][number];

function Replay({ swap }: { swap: WalletSwap }) {
  const { take, earlierSwap } = swap;
  const outputToken = swap.amount0 > 0n ? swap.token0 : swap.token1;
  return (
    <div className="space-y-1">
      {take.status === "simulated" ? (
        <>
          <div>{tokenAmount(take.coreOutput, outputToken)} replay output</div>
          <div className="text-xs text-muted-foreground">
            Gap {take.outputGap > 0n ? "+" : ""}{tokenAmount(take.outputGap, outputToken)}
          </div>
        </>
      ) : <Badge variant="secondary">{take.status === "pending" ? "Pending" : "Unavailable"}</Badge>}
      {earlierSwap && <Badge variant="outline" title="An earlier swap hit this pool in the same block">Approximate</Badge>}
      {earlierSwap === null && <div className="text-xs text-muted-foreground">Block order unavailable</div>}
    </div>
  );
}

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) notFound();
  const wallet = getAddress(address);

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Check another wallet
      </Link>
      <h1 className="text-4xl font-semibold tracking-tight">Wallet swaps</h1>
      <a href={`https://basescan.org/address/${wallet}`} className="mt-3 inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline sm:text-sm" title={wallet}>
        <span className="sm:hidden">{shortAddress(wallet)}</span>
        <span className="hidden sm:inline">{wallet}</span>
        <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </a>

      <Suspense fallback={<WalletSkeleton />}>
        <WalletResults wallet={wallet} />
      </Suspense>
    </div>
  );
}

async function WalletResults({ wallet }: { wallet: Address }) {
  const result = await readWallet(wallet);
  return (
    <div className="mt-8 space-y-4">
      {result.status === "needs-indexer" && (
        <Alert>
          <Database aria-hidden="true" />
          <AlertTitle>Wallet lookup needs an indexer key</AlertTitle>
          <AlertDescription>Configure an Alchemy Base mainnet URL as BASE_RPC_URL to look up wallet transfers.</AlertDescription>
        </Alert>
      )}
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
            Checked transactions from up to {transferLimit} recent indexed transfers in each direction.
            Rows show the PoolManager swaps in those transactions and their signed deltas before afterSwap.
            CoreSim compares logged output with a hookless replay using the logged input and the previous block’s state.
          </p>
          {result.swaps.length === 0 ? (
            <Card>
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon"><Wallet aria-hidden="true" /></EmptyMedia>
                  <EmptyTitle>No hooked swaps found</EmptyTitle>
                  <EmptyDescription>None of the checked transactions emitted a swap through a hooked Uniswap v4 pool.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            </Card>
          ) : (
            <Card className="py-1">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Pool / hook</TableHead>
                    <TableHead>PoolManager amounts</TableHead>
                    <TableHead>CoreSim take</TableHead>
                    <TableHead>Transaction</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.swaps.map((swap) => (
                    <TableRow key={`${swap.transactionHash}:${swap.logIndex}`}>
                      <TableCell>
                        <div className="font-mono text-xs" title={swap.poolId}>{shortAddress(swap.poolId)}</div>
                        <Link href={`/hook/${swap.key.hooks}`} title={swap.key.hooks} className="mt-1 inline-block font-mono text-xs text-primary hover:underline">
                          {shortAddress(swap.key.hooks)}
                        </Link>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {([[swap.amount0, swap.token0], [swap.amount1, swap.token1]] as const).map(
                          ([amount, token]) => (
                            <div key={token.address} title={token.address}>
                              {amount > 0n ? "+" : ""}{tokenAmount(amount, token)}
                              {!token.symbol && <span className="ml-1 font-mono text-xs text-muted-foreground">{shortAddress(token.address)}</span>}
                            </div>
                          ),
                        )}
                      </TableCell>
                      <TableCell><Replay swap={swap} /></TableCell>
                      <TableCell>
                        <a href={`https://basescan.org/tx/${swap.transactionHash}`} title={swap.transactionHash} className="inline-flex items-center gap-1 text-primary hover:underline">
                          <span className="font-mono text-xs">{shortAddress(swap.transactionHash)}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </a>
                        <div className="mt-1 text-xs text-muted-foreground">Block {numberFormat.format(swap.blockNumber)}</div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
