import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { numberFormat, shortAddress } from "@/lib/format";
import {
  directionLabel, hookedPools, outcomeLabels, poolTokens, takeOverOnePercent, webFeed,
  type FeedPool,
} from "@/lib/web-feed";

export const metadata = { title: "Hook leaderboard" };

const filters = [
  { value: "all", label: "All", href: "/hooks" },
  { value: "takes", label: "Takes more than 1%", href: "/hooks?filter=takes" },
  { value: "router-only", label: "Router only", href: "/hooks?filter=router-only" },
];

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function LatestProbe({ pool }: { pool: FeedPool }) {
  const probe = pool.latestProbe;
  if (!probe) return <span className="text-muted-foreground">No probe</span>;

  const rehearsal = probe.mode === "dry-run";
  const measured = probe.takeBps === null ? "Output gap unavailable" : `${numberFormat.format(probe.takeBps)} bps take`;
  return (
    <div className="space-y-1">
      <Badge variant={rehearsal ? "secondary" : "outline"}>
        {rehearsal ? "fork rehearsal" : probe.outcome === "verdict" ? "on-chain verdict" : "live attempt"}
      </Badge>
      <div>{probe.outcome === "refused" ? "Swap refused" : measured}</div>
      <div className="text-xs text-muted-foreground">{directionLabel(pool, probe.zeroForOne)}</div>
      <time className="block text-xs text-muted-foreground" dateTime={probe.time}>
        {dateFormat.format(new Date(probe.time))}
      </time>
      {!rehearsal && probe.txHash && (
        <a className="block text-xs text-primary hover:underline" href={`https://basescan.org/tx/${probe.txHash}`}>
          Probe transaction
        </a>
      )}
    </div>
  );
}

export default async function HooksPage({ searchParams }: {
  searchParams: Promise<{ filter?: string | string[] }>;
}) {
  const { filter } = await searchParams;
  const activeFilter = filters.find(({ value }) => value === filter) ?? filters[0];
  const pools = activeFilter.value === "takes"
    ? hookedPools.filter((pool) => takeOverOnePercent(pool) > 0)
    : activeFilter.value === "router-only"
      ? hookedPools.filter((pool) => pool.prescreen?.outcome === "router only")
      : hookedPools;
  const { window, prescreenBlock } = webFeed;

  return (
    <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Hook leaderboard</h1>
      <p className="mt-3 text-muted-foreground">
        Hooked Base pools ranked by combined UniversalRouter and 0x Settler swap counts.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        {window.days}-day scan, {dateFormat.formatRange(new Date(window.fromTime), new Date(window.toTime))} (UTC).
        {" "}Scan blocks {numberFormat.format(window.fromBlock)}–{numberFormat.format(window.toBlock)}.
        {" "}{prescreenBlock === null ? "Pre-screen unavailable." : `Pre-screen at Base block ${numberFormat.format(prescreenBlock)}.`}
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter pools" className="flex flex-wrap gap-2">
          {filters.map(({ value, label, href }) => (
            <Link
              key={value}
              href={href}
              aria-current={value === activeFilter.value ? "page" : undefined}
              className={buttonVariants({ variant: value === activeFilter.value ? "default" : "outline" })}
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="text-sm tabular-nums text-muted-foreground">
          {numberFormat.format(pools.length)} of {numberFormat.format(hookedPools.length)} pools
        </p>
      </div>

      <Card className="mt-4 py-1">
        {pools.length === 0 ? (
          <Empty>
            <EmptyHeader><EmptyTitle>{hookedPools.length ? "No pools match this filter" : "No pool scan data yet"}</EmptyTitle></EmptyHeader>
          </Empty>
        ) : (
          <Table aria-label="Hooked Base pools">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Pair</TableHead>
                <TableHead>Hook</TableHead>
                <TableHead className="text-right">UniversalRouter</TableHead>
                <TableHead className="text-right">0x Settler</TableHead>
                <TableHead>Hookless gap</TableHead>
                <TableHead>Refusal pattern</TableHead>
                <TableHead className="pr-4">Latest probe</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pools.map((pool) => {
                const { poolId, key, prescreen } = pool;
                return (
                  <TableRow key={poolId}>
                    <TableCell className="pl-4">
                      <div className="font-medium">{poolTokens(pool).join(" / ")}</div>
                      <div className="font-mono text-xs text-muted-foreground" title={poolId}>{shortAddress(poolId)}</div>
                    </TableCell>
                    <TableCell>
                      <Link href={`/hook/${key.hooks}`} prefetch={false} title={key.hooks} className="font-mono text-xs text-primary hover:underline">
                        {shortAddress(key.hooks)}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{numberFormat.format(pool.routerSwaps30d)}</TableCell>
                    <TableCell className="text-right tabular-nums">{numberFormat.format(pool.settlerSwaps30d)}</TableCell>
                    <TableCell>
                      {prescreen?.directions.length ? (
                        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 text-xs">
                          {prescreen.directions.map(({ zeroForOne, gapBps, paths }) => {
                            const outputs = Object.values(paths);
                            const unavailable = outputs.length > 0 && outputs.every((output) => output === null)
                              ? "nobody could swap"
                              : "unavailable";
                            return (
                              <div className="contents" key={String(zeroForOne)}>
                                <dt className="text-muted-foreground">{directionLabel(pool, zeroForOne)}</dt>
                                <dd className="text-right tabular-nums">
                                  {gapBps === null ? unavailable : `${numberFormat.format(gapBps)} bps`}
                                </dd>
                              </div>
                            );
                          })}
                        </dl>
                      ) : "Unavailable"}
                    </TableCell>
                    <TableCell>
                      {prescreen ? <Badge variant="outline">{outcomeLabels[prescreen.outcome]}</Badge> : "Not screened"}
                    </TableCell>
                    <TableCell className="pr-4"><LatestProbe pool={pool} /></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-sm text-muted-foreground">
        Positive gaps mean less output than the hookless re-run. The pre-screen compares the sender paths tested at that block.
      </p>
    </div>
  );
}
