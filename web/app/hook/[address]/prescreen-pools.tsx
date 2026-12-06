import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { numberFormat } from "@/lib/format";
import { directionLabel, outcomeLabels, pathGapBps, poolTokens, type FeedDirection, type FeedPool } from "@/lib/web-feed";

function DirectionTable({ pool, direction }: { pool: FeedPool; direction: FeedDirection }) {
  const { coreOut, quoterOut, paths, zeroForOne, amountIn } = direction;
  const label = directionLabel(pool, zeroForOne);
  const rows = [
    { path: "Hookless re-run", output: coreOut, missing: "Unavailable", gap: null },
    ...Object.entries(paths).map(([path, output]) => ({
      path, output, missing: "Refused", gap: pathGapBps(coreOut, output),
    })),
    { path: "V4Quoter (quote)", output: quoterOut, missing: "Quote failed", gap: pathGapBps(coreOut, quoterOut) },
  ];

  return (
    <div className="min-w-0 rounded-lg border">
      <div className="space-y-1 border-b px-3 py-3">
        <h4 className="font-medium">{label}</h4>
        <p className="text-xs break-all text-muted-foreground">Input {numberFormat.format(BigInt(amountIn))} raw units</p>
      </div>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            <TableHead>Path</TableHead>
            <TableHead className="text-right">Output</TableHead>
            <TableHead className="text-right">Gap</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ path, output, missing, gap }) => (
            <TableRow key={path}>
              <TableCell className="whitespace-normal">{path}</TableCell>
              <TableCell className="text-right tabular-nums">
                {output === null ? <span className="text-muted-foreground">{missing}</span> : numberFormat.format(BigInt(output))}
              </TableCell>
              <TableCell className="text-right tabular-nums">{gap === null ? "—" : `${numberFormat.format(gap)} bps`}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function PrescreenPools({ pools }: { pools: FeedPool[] }) {
  if (pools.length === 0) return null;

  return (
    <section aria-labelledby="prescreen-pools" className="space-y-4">
      <div>
        <h2 id="prescreen-pools" className="text-xl font-semibold">Pool pre-screen</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Read-only tests of each sender path. Output is in raw token units. Positive gaps mean less output than the hookless re-run.
        </p>
      </div>
      {pools.map((pool) => {
        const { key, poolId, prescreen } = pool;
        return (
          <Card id={`pool-${poolId}`} key={poolId} className="scroll-mt-6">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <CardTitle><h3>{poolTokens(pool).join(" / ")}</h3></CardTitle>
                  <CardDescription className="break-all font-mono text-xs">{poolId}</CardDescription>
                  {prescreen && (
                    <CardDescription>Base block {numberFormat.format(prescreen.block)} · {outcomeLabels[prescreen.outcome]}</CardDescription>
                  )}
                </div>
                <Link href={{ pathname: "/swap", query: key }} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Swap with a take limit
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              {prescreen?.directions.length ? (
                <div className="grid gap-3 lg:grid-cols-2">
                  {prescreen.directions.map((direction) => (
                    <DirectionTable key={String(direction.zeroForOne)} pool={pool} direction={direction} />
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">No pre-screen measurements for this pool.</p>
              )}
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
