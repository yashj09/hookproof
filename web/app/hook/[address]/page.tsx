import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { getAddress, isAddress, zeroAddress } from "viem";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { shortAddress } from "@/lib/format";
import { poolsForHook } from "@/lib/hooked-pools";

export const metadata = { title: "Hook details" };

export default async function HookPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address) || address === zeroAddress) notFound();
  const hook = getAddress(address);
  const pools = poolsForHook(hook);

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <Link href="/hooks" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Hook leaderboard
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">Hook details</h1>
        <Badge variant="secondary">No probe yet</Badge>
      </div>
      <a href={`https://basescan.org/address/${hook}`} className="mt-3 inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline sm:text-sm" title={hook}>
        <span className="sm:hidden">{shortAddress(hook)}</span>
        <span className="hidden sm:inline">{hook}</span>
        <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </a>
      <Card className="mt-8">
        <CardHeader><CardTitle>Pools</CardTitle></CardHeader>
        <CardContent>
          {pools.length === 0 ? (
            <p className="text-sm text-muted-foreground">No scan records for this hook yet.</p>
          ) : (
            <ul className="divide-y">
              {pools.map(({ poolId, key }) => (
                <li key={poolId} className="space-y-1 py-3 first:pt-0 last:pb-0">
                  <div className="font-mono text-xs break-all">{poolId}</div>
                  <div className="text-sm text-muted-foreground">
                    <span title={key.currency0}>{key.currency0 === zeroAddress ? "ETH" : shortAddress(key.currency0)}</span>
                    {" / "}
                    <span title={key.currency1}>{key.currency1 === zeroAddress ? "ETH" : shortAddress(key.currency1)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
