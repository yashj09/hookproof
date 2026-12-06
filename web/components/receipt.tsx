import { formatUnits } from "viem";
import { cn } from "@/lib/utils";
import { costPercent, humanAmount, numberFormat } from "@/lib/format";
import { NumberTicker } from "@/components/number-ticker";

export type Token = { symbol: string | null; decimals: number | null };

// Costs under one basis point are within the contracts' own tolerance and read as a match.
export const matches = (costBps: number) => costBps < 1;

export function Amount({ raw, token, className }: { raw: bigint; token: Token; className?: string }) {
  if (token.decimals === null) {
    return <span className={cn("measured", className)}>{numberFormat.format(raw)} raw units</span>;
  }
  return (
    <span className={cn("measured", className)} title={`${formatUnits(raw, token.decimals)} ${token.symbol ?? ""}`.trim()}>
      {humanAmount(raw, token.decimals)}{token.symbol ? ` ${token.symbol}` : ""}
    </span>
  );
}

export function Cost({ bps, animate, className }: { bps: number; animate?: boolean; className?: string }) {
  const tone = matches(bps) ? "text-match" : "text-loss";
  return (
    <span className={cn("measured", tone, className)} title={`${numberFormat.format(bps)} bps`}>
      {animate ? <NumberTicker value={bps / 100} suffix="%" /> : costPercent(bps)}
    </span>
  );
}

// Expected output as the full track; the part the hook kept is cut from the right in the loss colour.
export function SplitBar({ expected, received, className }: { expected: bigint; received: bigint; className?: string }) {
  const share = expected > 0n ? Math.min(1, Math.max(0, Number(received * 10_000n / expected) / 10_000)) : 1;
  const same = received >= expected;
  return (
    <div role="img" aria-label={`Received ${(share * 100).toFixed(2)}% of the output of the re-run without the hook`}
      className={cn("flex h-2 overflow-hidden rounded-sm bg-sunken", className)}>
      <div className={cn("bar-grow", same ? "bg-match" : "bg-rule-strong")} style={{ flexGrow: share, flexBasis: 0 }} />
      {!same && <div className="bar-shrink bg-loss" style={{ flexGrow: 1 - share, flexBasis: 0 }} />}
    </div>
  );
}

export function ReceiptRow({ label, note, tone, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  tone?: "loss" | "match";
  children: React.ReactNode;
}) {
  return (
    <div className={cn(
      "flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 px-4 py-3 sm:px-5",
      tone === "loss" && "bg-loss-soft", tone === "match" && "bg-match-soft",
    )}>
      <dt className="text-sm text-muted-foreground">
        {label}
        {note && <span className="block text-xs">{note}</span>}
      </dt>
      <dd className="measured text-right text-[0.9375rem]">{children}</dd>
    </div>
  );
}

// One swap, twice: what the re-run without the hook returns and what was actually received.
// The cost figure leads, the two bars show it, and the amounts sit beside them.
export function Comparison({ input, output, amountIn, expected, received, receivedLabel = "Received", receivedNote, costBps, animate, size = "row" }: {
  input: Token;
  output: Token;
  amountIn: bigint;
  expected: bigint;
  received: bigint | null;
  receivedLabel?: string;
  receivedNote?: React.ReactNode;
  costBps: number | null;
  animate?: boolean;
  size?: "hero" | "row";
}) {
  const same = costBps !== null && matches(costBps);
  const less = received === null ? null : expected - received;
  const share = received === null || expected <= 0n ? 0 : Math.min(1, Math.max(0, Number(received * 10_000n / expected) / 10_000));
  const hero = size === "hero";
  return (
    <div className={cn("flex flex-col", hero ? "gap-6 p-5 sm:p-7" : "gap-5 p-4 sm:p-5")}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p className="flex flex-col gap-1.5">
          <span className="eyebrow">Hook cost</span>
          {costBps === null
            ? <span className={cn("reading text-muted-foreground", hero ? "text-6xl" : "text-4xl")}>n/a</span>
            : <Cost bps={costBps} animate={animate} className={cn("reading font-medium", hero ? "text-7xl sm:text-[5.5rem]" : "text-5xl sm:text-6xl")} />}
        </p>
        {received !== null && costBps !== null && (
          <p className={cn("text-sm", same ? "text-match" : "text-loss")}>
            {same || less === null || less <= 0n
              ? "Same as the re-run"
              : <><Amount raw={less} token={output} /> less</>}
          </p>
        )}
      </div>

      <dl className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <dt className="text-sm text-muted-foreground">Without the hook</dt>
            <dd className="text-[0.9375rem]"><Amount raw={expected} token={output} /></dd>
          </div>
          <div aria-hidden="true" className={cn("overflow-hidden rounded-full bg-sunken", hero ? "h-3.5" : "h-2.5")}>
            <div className="grow-x h-full rounded-full bg-rule-strong" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <dt className="text-sm text-muted-foreground">{receivedLabel}</dt>
            <dd className="text-[0.9375rem]">
              {received === null
                ? <span className="text-muted-foreground">Every sender was refused</span>
                : <Amount raw={received} token={output} className={same ? "text-match" : "text-loss"} />}
            </dd>
          </div>
          <div role="img" aria-label={received === null ? "Nothing received" : `Received ${(share * 100).toFixed(2)}% of the output of the re-run without the hook`}
            className={cn("flex overflow-hidden rounded-full bg-sunken", hero ? "h-3.5" : "h-2.5")}>
            {received !== null && (
              <>
                <div className={cn("grow-x h-full", same ? "bg-match" : "bg-foreground")}
                  style={{ width: `${share * 100}%`, "--d": 2 } as React.CSSProperties} />
                {!same && <div className="pop hatch-loss h-full flex-1" style={{ "--d": 50 } as React.CSSProperties} />}
              </>
            )}
          </div>
        </div>
      </dl>

      <p className="text-xs text-muted-foreground">
        Swapped in <Amount raw={amountIn} token={input} className="text-ink-soft" />
        {receivedNote && <>, {receivedNote}</>}
      </p>
    </div>
  );
}
