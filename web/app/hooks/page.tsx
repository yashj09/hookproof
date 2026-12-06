import Link from "next/link";
import { Cost, matches } from "@/components/receipt";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { numberFormat, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import { outcomeLabels, poolCostBps, poolTokens, poolsByCost, swapCount, takeOverOnePercent, webFeed } from "@/lib/web-feed";

export const metadata = { title: "Hooks by cost" };

const filters = [
  { value: "all", label: "All" },
  { value: "takes", label: "Costs more than 1%" },
  { value: "router-only", label: "UniversalRouter only" },
];
const firstPage = 25;
const reproduce = "https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast";
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const largestCost = Math.max(...poolsByCost.map((pool) => poolCostBps(pool) ?? 0));

function href(filter: string, all: boolean) {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("filter", filter);
  if (all) params.set("show", "all");
  return params.size ? `/hooks?${params}` : "/hooks";
}

export default async function HooksPage({ searchParams }: {
  searchParams: Promise<{ filter?: string | string[]; show?: string | string[] }>;
}) {
  const { filter, show } = await searchParams;
  const active = filters.find(({ value }) => value === filter) ?? filters[0];
  const matching = active.value === "takes"
    ? poolsByCost.filter((pool) => takeOverOnePercent(pool) > 0)
    : active.value === "router-only"
      ? poolsByCost.filter((pool) => pool.prescreen?.outcome === "router only")
      : poolsByCost;
  const pools = show === "all" ? matching : matching.slice(0, firstPage);
  const { window, prescreenBlock } = webFeed;

  return (
    <div className="page flex flex-col gap-8 py-10 sm:py-14">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl sm:text-5xl">Hooks by cost</h1>
        <p className="max-w-2xl text-pretty text-lg text-ink-soft">
          Every hooked pool we measured on Base mainnet, the most expensive first.
        </p>
      </header>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Filter pools" className="flex flex-wrap gap-2">
            {filters.map(({ value, label }) => (
              <Button asChild key={value} size="sm" variant={value === active.value ? "secondary" : "ghost"}
                className={cn(value === active.value && "border-rule-strong")}>
                <Link href={href(value, false)} aria-current={value === active.value ? "page" : undefined}>{label}</Link>
              </Button>
            ))}
          </nav>
          <p className="text-sm text-muted-foreground">
            Showing <span className="measured">{pools.length}</span> of <span className="measured">{numberFormat.format(matching.length)}</span> pools
          </p>
        </div>

        {pools.length === 0 ? (
          <Empty className="border-y">
            <EmptyHeader><EmptyTitle>{poolsByCost.length ? "No pools match this filter" : "No pool measurements yet"}</EmptyTitle></EmptyHeader>
          </Empty>
        ) : (
          <Table aria-label="Hooked Base pools by hook cost" className="border-y">
            <TableHeader className="sr-only sm:not-sr-only">
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className="pl-0">Pool</TableHead>
                <TableHead scope="col">Hook cost</TableHead>
                <TableHead scope="col" className="text-right">Swaps in {window.days} days</TableHead>
                <TableHead scope="col" className="pr-0 sm:pl-8">Who can swap</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="stagger">
              {pools.map((pool, index) => {
                const { poolId, key, prescreen } = pool;
                const cost = poolCostBps(pool);
                const detail = `/hook/${key.hooks}#pool-${poolId}`;
                return (
                  <TableRow key={poolId} style={{ "--i": index } as React.CSSProperties}
                    className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 sm:table-row sm:py-0">
                    <TableCell className="order-2 col-span-2 p-0 whitespace-normal sm:p-2 sm:pl-0">
                      <Link href={detail} className="link font-medium wrap-anywhere">{poolTokens(pool).join(" / ")}</Link>
                      <span className="measured ml-3 text-xs text-muted-foreground sm:ml-0 sm:block" title={key.hooks}>{shortAddress(key.hooks)}</span>
                    </TableCell>
                    <TableCell className="order-1 col-span-2 p-0 sm:p-2">
                      {cost === null ? <span className="text-muted-foreground">{prescreen ? "No swap completed" : "Not measured"}</span> : (
                        <div className="flex items-center gap-3">
                          <Cost bps={cost} className="w-[4.5rem] text-xl sm:text-base" />
                          <div className="h-1.5 w-28 overflow-hidden rounded-sm bg-sunken" aria-hidden="true">
                            <div className={cn("bar-grow h-full", matches(cost) ? "bg-match" : "bg-loss")}
                              style={{ transform: `scaleX(${matches(cost) ? 0.012 : Math.max(0.012, cost / largestCost)})` }} />
                          </div>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="measured order-3 p-0 text-muted-foreground sm:p-2 sm:text-right sm:text-foreground"
                      title={`UniversalRouter ${numberFormat.format(pool.routerSwaps30d)}, 0x Settler ${numberFormat.format(pool.settlerSwaps30d)}`}>
                      {numberFormat.format(swapCount(pool))}<span className="font-sans sm:hidden"> swaps</span>
                    </TableCell>
                    <TableCell className="order-4 p-0 text-right text-muted-foreground sm:p-2 sm:pr-0 sm:pl-8 sm:text-left sm:text-foreground">
                      {prescreen ? outcomeLabels[prescreen.outcome] : "Not measured"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {pools.length < matching.length && (
          <Button asChild variant="outline" className="self-start">
            <Link href={href(active.value, true)} scroll={false}>Show all {numberFormat.format(matching.length)} pools</Link>
          </Button>
        )}
      </div>

      <p className="max-w-3xl text-sm text-muted-foreground">
        Swaps counted from <span className="measured">{dateFormat.format(new Date(window.fromTime))}</span> to{" "}
        <span className="measured">{dateFormat.format(new Date(window.toTime))}</span> (UTC), sent by UniversalRouter or 0x Settler.
        {prescreenBlock !== null && <> Costs measured at Base block <span className="measured">{numberFormat.format(prescreenBlock)}</span>.</>}
        {" "}A pool’s cost is the larger of its two swap directions. <a href={reproduce} className="link text-foreground">Reproduce a measurement</a>.
      </p>
    </div>
  );
}
