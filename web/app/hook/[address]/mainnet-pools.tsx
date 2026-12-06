import { Comparison, type Token } from "@/components/receipt";
import { SenderTable } from "@/components/sender-table";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Tile } from "@/components/visuals";
import { numberFormat } from "@/lib/format";
import {
  directionLabel, directionTokens, outcomeLabels, pathGapBps, poolTokens, senderResults, swapCount,
  type FeedDirection, type FeedPool,
} from "@/lib/web-feed";

function Direction({ pool, direction }: { pool: FeedPool; direction: FeedDirection }) {
  const { coreOut, quoterOut, paths, zeroForOne, amountIn, gapBps, refusalReason } = direction;
  const label = directionLabel(pool, zeroForOne);
  const { input, output } = directionTokens(pool, zeroForOne) as { input: Token; output: Token };
  const { completed, refused, total, uniform } = senderResults(direction);
  // When senders received different amounts, the receipt shows the smallest and the table shows each.
  const received = completed.length
    ? completed.map(({ output }) => BigInt(output)).reduce((least, value) => value < least ? value : least)
    : null;
  const note = completed.length === 0 ? undefined
    : !uniform ? "the smallest amount; it differs by sender"
    : refused.length === 0 ? `same on all ${total} senders`
    : `same on the ${completed.length} of ${total} senders that were not refused`;
  const rows = [
    ...Object.entries(paths).map(([sender, value]) => ({
      sender, output: value === null ? null : BigInt(value), costBps: pathGapBps(coreOut, value),
    })),
    { sender: "V4Quoter (quote only)", output: quoterOut === null ? null : BigInt(quoterOut), costBps: pathGapBps(coreOut, quoterOut), missing: "Quote failed" },
  ];

  return (
    <Tile glow index={zeroForOne ? 0 : 1} className="flex min-w-0 flex-col">
      <h3 className="border-b px-4 py-3.5 text-lg font-medium tracking-[-0.02em] wrap-anywhere sm:px-5">{label}</h3>
      {coreOut === null ? (
        <p className="px-4 py-4 text-muted-foreground sm:px-5">The re-run without the hook could not be computed for this direction.</p>
      ) : (
        <Comparison input={input} output={output} amountIn={BigInt(amountIn)} expected={BigInt(coreOut)}
          received={received} receivedNote={note} costBps={gapBps} />
      )}
      {refusalReason && (
        <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">
          Refusals: <span className="measured wrap-anywhere">{refusalReason}</span>
        </p>
      )}
      <Accordion type="single" collapsible className="mt-auto border-t">
        <AccordionItem value="senders">
          <AccordionTrigger className="px-4 sm:px-5">All {total} senders</AccordionTrigger>
          <AccordionContent className="pb-0">
            <SenderTable label={`${label}, by sender`} rows={rows} token={output} />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Tile>
  );
}

export function MainnetPools({ pools }: { pools: FeedPool[] }) {
  return (
    <>
      {pools.map((pool) => {
        const { poolId, prescreen } = pool;
        return (
          <section id={`pool-${poolId}`} key={poolId} aria-labelledby={`title-${poolId}`} className="flex scroll-mt-6 flex-col gap-4">
            <div data-reveal="" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <h2 id={`title-${poolId}`} className="display text-3xl wrap-anywhere sm:text-5xl">{poolTokens(pool).join(" / ")}</h2>
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span><span className="measured text-foreground">{numberFormat.format(swapCount(pool))}</span> swaps in 30 days</span>
                {prescreen && <Badge variant="outline">{outcomeLabels[prescreen.outcome] === "Anyone" ? "Open to any sender" : outcomeLabels[prescreen.outcome]}</Badge>}
              </p>
            </div>
            {prescreen?.directions.length ? (
              <div className="grid gap-4 lg:grid-cols-2">
                {prescreen.directions.map((direction) => (
                  <Direction key={String(direction.zeroForOne)} pool={pool} direction={direction} />
                ))}
              </div>
            ) : <p className="text-muted-foreground">No measurement for this pool yet.</p>}
          </section>
        );
      })}
    </>
  );
}
