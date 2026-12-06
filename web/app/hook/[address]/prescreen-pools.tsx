import Link from "next/link";
import { CopyHex } from "@/components/copy-hex";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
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
    <Card size="sm" className="min-w-0">
      <CardHeader>
        <CardTitle><h4 className="wrap-anywhere">{label}</h4></CardTitle>
        <CardDescription className="wrap-anywhere">Input {numberFormat.format(BigInt(amountIn))} raw units</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Path</TableHead>
              <TableHead scope="col" className="w-[55%] text-right sm:w-auto">Output<span className="sm:hidden"> / gap</span></TableHead>
              <TableHead scope="col" className="hidden text-right sm:table-cell">Gap</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ path, output, missing, gap }) => {
              const gapLabel = gap === null ? "—" : `${numberFormat.format(gap)} bps`;
              return (
                <TableRow key={path}>
                  <TableCell className="whitespace-normal">{path}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-normal">
                    {output === null ? <span className="text-muted-foreground">{missing}</span> : (
                      numberFormat.formatToParts(BigInt(output)).map(({ type, value }, index) =>
                        type === "group" ? <span key={index}>{value}<wbr /></span> : value
                      )
                    )}
                    <div className="text-muted-foreground sm:hidden">{gapLabel}</div>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{gapLabel}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function PrescreenPools({ pools }: { pools: FeedPool[] }) {
  if (pools.length === 0) return null;

  return (
    <section aria-labelledby="prescreen-pools" className="flex flex-col gap-4">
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
              <CardTitle><h3 className="wrap-anywhere">{poolTokens(pool).join(" / ")}</h3></CardTitle>
              <CardDescription>
                <CopyHex value={poolId} label="pool ID" />
              </CardDescription>
              {prescreen && (
                <CardDescription>Base block {numberFormat.format(prescreen.block)} · {outcomeLabels[prescreen.outcome]}</CardDescription>
              )}
            </CardHeader>
            <CardContent>
              {prescreen?.directions.length ? (
                <div className="grid gap-3 lg:grid-cols-2">
                  {prescreen.directions.map((direction) => (
                    <DirectionTable key={String(direction.zeroForOne)} pool={pool} direction={direction} />
                  ))}
                </div>
              ) : (
                <Empty><EmptyHeader><EmptyTitle>No pre-screen measurements for this pool</EmptyTitle></EmptyHeader></Empty>
              )}
            </CardContent>
            <CardFooter>
              <Button asChild variant="outline">
                <Link href={{ pathname: "/swap", query: key }}>Swap with a take limit</Link>
              </Button>
            </CardFooter>
          </Card>
        );
      })}
    </section>
  );
}
