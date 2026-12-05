import Link from "next/link";
import { Layers3 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { numberFormat, shortAddress, usdFormat } from "@/lib/format";
import { hookedPools } from "@/lib/hooked-pools";

export const metadata = { title: "Hook leaderboard" };

export default function HooksPage() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Hook leaderboard</h1>
      <p className="mt-3 text-muted-foreground">
        Hooked Base pools ranked by UniversalRouter and 0x Settler swap counts over 30 days.
      </p>
      <Card className="mt-8 py-1">
        {hookedPools.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Layers3 aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>No pool scan data yet</EmptyTitle>
              <EmptyDescription>Rankings appear once the Hookproof agent publishes its Base pool scan.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Hook</TableHead>
                <TableHead>Pool</TableHead>
                <TableHead className="text-right">UniversalRouter</TableHead>
                <TableHead className="text-right">0x Settler</TableHead>
                <TableHead className="text-right">Other senders</TableHead>
                <TableHead className="text-right">Volume</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {hookedPools.map((pool) => (
                <TableRow key={pool.poolId}>
                  <TableCell>
                    <Link href={`/hook/${pool.key.hooks}`} title={pool.key.hooks} className="font-mono text-xs text-primary hover:underline">
                      {shortAddress(pool.key.hooks)}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono text-xs" title={pool.poolId}>{shortAddress(pool.poolId)}</TableCell>
                  <TableCell className="text-right tabular-nums">{numberFormat.format(pool.routerSwaps30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{numberFormat.format(pool.settlerSwaps30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{numberFormat.format(pool.otherSenders30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pool.volumeUsd30d === null ? "Unavailable" : usdFormat.format(pool.volumeUsd30d)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
