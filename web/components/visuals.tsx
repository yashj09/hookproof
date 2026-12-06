import { cn } from "@/lib/utils";
import { GlowingEffect } from "@/components/fx/glowing-effect";

type Tone = "loss" | "match" | "ink" | "amber";

const fill: Record<Tone, string> = {
  loss: "bg-loss",
  match: "bg-match",
  ink: "bg-foreground",
  amber: "bg-primary",
};

// A surface block: rises in on scroll, lights under the pointer, and can carry the glowing border.
export function Tile({ glow, index, className, children, ...props }: React.ComponentProps<"div"> & {
  glow?: boolean;
  index?: number;
}) {
  return (
    <div data-reveal="" data-spotlight="" className={cn("tile", className)}
      style={index === undefined ? undefined : { "--i": index } as React.CSSProperties} {...props}>
      {glow && <GlowingEffect />}
      {children}
    </div>
  );
}

// `total` pools as a grid of dots, the first `lit` of them filled.
export function DotGrid({ lit, total, tone, className }: { lit: number; total: number; tone: Tone; className?: string }) {
  return (
    <div role="img" aria-label={`${lit} of ${total}`} className={cn("grid grid-cols-10 gap-1.5", className)}>
      {Array.from({ length: total }, (_, index) => (
        <span key={index} style={{ "--d": index } as React.CSSProperties}
          className={cn("pop aspect-square rounded-full", index < lit ? fill[tone] : "bg-border")} />
      ))}
    </div>
  );
}

const ringLength = 2 * Math.PI * 42;

export function Ring({ share, className, children }: { share: number; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("relative grid place-items-center", className)}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label={`${(share * 100).toFixed(1)}%`}>
        <circle cx="50" cy="50" r="42" fill="none" strokeWidth="9" className="stroke-sunken" />
        <circle cx="50" cy="50" r="42" fill="none" strokeWidth="9" strokeLinecap="round" className="ring-arc stroke-primary"
          strokeDasharray={ringLength}
          style={{ "--len": ringLength, "--off": ringLength * (1 - share) } as React.CSSProperties} />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  );
}

// A thick horizontal meter that grows to `share` of its track.
export function Meter({ share, tone, delay = 0, className }: { share: number; tone: Tone | "rule"; delay?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-2.5 overflow-hidden rounded-full bg-sunken", className)}>
      <div className={cn("grow-x h-full rounded-full", tone === "rule" ? "bg-rule-strong" : fill[tone])}
        style={{ width: `${Math.max(1.5, Math.min(100, share * 100))}%`, "--d": delay } as React.CSSProperties} />
    </div>
  );
}
