import Link from "next/link";
import { NumberTicker } from "@/components/number-ticker";
import { Cost, matches } from "@/components/receipt";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Meter, Tile } from "@/components/visuals";
import { numberFormat, shortAddress } from "@/lib/format";
import { outcomeLabels, poolCostBps, poolTokens, poolsByCost, swapCount, takeOverOnePercent, webFeed } from "@/lib/web-feed";
import { FilterTabs } from "./filter-tabs";

export const metadata = { title: "Hooks by cost" };

const firstPage = 25;
const reproduce = "https://github.com/yashj09/hookproof/blob/main/agent/data/spike-report.md#reproduce-the-hookless-re-run-with-cast";
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const largestCost = Math.max(...poolsByCost.map((pool) => poolCostBps(pool) ?? 0));
const measured = poolsByCost.filter((pool) => pool.prescreen);
const overOnePercent = poolsByCost.filter((pool) => takeOverOnePercent(pool) > 0);
const routerOnly = poolsByCost.filter((pool) => pool.prescreen?.outcome === "router only");

const filters = [
  { value: "all", label: "All", pools: poolsByCost },
  { value: "takes", label: "Costs over 1%", pools: overOnePercent },
  { value: "router-only", label: "UniversalRouter only", pools: routerOnly },
];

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
  const matching = active.pools;
  const pools = show === "all" ? matching : matching.slice(0, firstPage);
  const { window, prescreenBlock } = webFeed;

  return (
    <div className="page flex flex-col gap-10 py-10 sm:py-16">
      <header data-reveal="" className="flex flex-col gap-3">
        <p className="eyebrow">Base mainnet</p>
        <h1 className="display text-5xl sm:text-7xl">Hooks by cost</h1>
      </header>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-[1.35fr_1fr_1fr]">
        <Tile glow index={0} className="col-span-2 flex flex-col justify-between gap-6 bg-loss-soft p-6 sm:col-span-1">
          <p className="eyebrow">Largest cost</p>
          <Cost bps={largestCost} animate className="reading text-7xl font-medium sm:text-[5.5rem]" />
        </Tile>
        <Tile glow index={1} className="flex flex-col justify-between gap-6 p-5 sm:p-6">
          <p className="eyebrow">Pools over 1%</p>
          <p className="reading text-5xl font-medium text-loss sm:text-7xl">
            <NumberTicker value={overOnePercent.length} decimals={0} />
            <span className="ml-2 hidden font-sans text-base tracking-normal text-muted-foreground sm:inline">pools</span>
          </p>
        </Tile>
        <Tile glow index={2} className="flex flex-col justify-between gap-6 p-5 sm:p-6">
          <p className="eyebrow">Pools measured</p>
          <p className="reading text-5xl font-medium sm:text-7xl">
            <NumberTicker value={measured.length} decimals={0} />
            <span className="ml-2 hidden font-sans text-base tracking-normal text-muted-foreground sm:inline">pools</span>
          </p>
        </Tile>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterTabs active={active.value}
            tabs={filters.map(({ value, label, pools: list }) => ({ value, label, href: href(value, false), count: list.length }))} />
          <p className="text-sm text-muted-foreground">
            Showing <span className="measured">{pools.length}</span> of <span className="measured">{numberFormat.format(matching.length)}</span>
          </p>
        </div>

        {pools.length === 0 ? (
          <Empty className="rounded-2xl border">
            <EmptyHeader><EmptyTitle>{poolsByCost.length ? "No pools match this filter" : "No pool measurements yet"}</EmptyTitle></EmptyHeader>
          </Empty>
        ) : (
          <ol aria-label="Hooked Base pools by hook cost" className="flex flex-col gap-2">
            {pools.map((pool, index) => {
              const { poolId, key, prescreen } = pool;
              const cost = poolCostBps(pool);
              return (
                <li key={poolId} data-reveal="" data-spotlight="" style={{ "--i": index < 8 ? index : 0 } as React.CSSProperties}
                  className="tile grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 p-4 transition-colors hover:border-rule-strong sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:px-5">
                  <p className="col-span-2 sm:col-span-1">
                    {cost === null
                      ? <span className="text-sm text-muted-foreground">{prescreen ? "No swap completed" : "Not measured"}</span>
                      : <Cost bps={cost} className="reading text-4xl font-medium sm:text-3xl" />}
                  </p>
                  <div className="flex min-w-0 flex-col gap-2">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <Link href={`/hook/${key.hooks}#pool-${poolId}`}
                        className="text-lg font-medium tracking-[-0.02em] wrap-anywhere after:absolute after:inset-0 after:rounded-2xl">
                        {poolTokens(pool).join(" / ")}
                      </Link>
                      <span className="measured text-xs text-muted-foreground" title={key.hooks}>{shortAddress(key.hooks)}</span>
                    </p>
                    {cost !== null && <Meter share={matches(cost) ? 0 : cost / largestCost} tone={matches(cost) ? "match" : "loss"} className="h-2.5" />}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 self-start sm:self-center">
                    <Badge variant={prescreen?.outcome === "same for all" ? "secondary" : "outline"}>
                      {prescreen ? outcomeLabels[prescreen.outcome] : "Not measured"}
                    </Badge>
                    <span className="measured text-xs text-muted-foreground"
                      title={`UniversalRouter ${numberFormat.format(pool.routerSwaps30d)}, 0x Settler ${numberFormat.format(pool.settlerSwaps30d)}`}>
                      {numberFormat.format(swapCount(pool))} swaps
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {pools.length < matching.length && (
          <Button asChild variant="outline" size="lg" className="self-center">
            <Link href={href(active.value, true)} scroll={false}>Show all {numberFormat.format(matching.length)} pools</Link>
          </Button>
        )}
      </div>

      <p className="max-w-3xl text-xs text-muted-foreground">
        Swaps from <span className="measured">{dateFormat.format(new Date(window.fromTime))}</span> to{" "}
        <span className="measured">{dateFormat.format(new Date(window.toTime))}</span> (UTC, {window.days} days), sent by UniversalRouter or 0x Settler.
        {prescreenBlock !== null && <> Costs measured at Base block <span className="measured">{numberFormat.format(prescreenBlock)}</span>.</>}
        {" "}A pool’s cost is the larger of its two directions. <a href={reproduce} className="link text-foreground">Reproduce a measurement</a>.
      </p>
    </div>
  );
}
