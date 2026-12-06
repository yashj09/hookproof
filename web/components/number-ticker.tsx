"use client";

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";

const grouped = new Intl.NumberFormat("en-US");

// Counts up to a measured figure when it scrolls into view. The server renders the final value,
// so the figure is correct without scripting and under reduced motion.
export function NumberTicker({ value, decimals = 2, suffix = "", className }: {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const [state, setState] = useState<"pending" | "done">("pending");
  const format = (n: number) => (decimals === 0 ? grouped.format(Math.round(n)) : n.toFixed(decimals)) + suffix;
  const final = format(value);

  useEffect(() => {
    const node = ref.current;
    setState("done");
    if (!node || reduced || value === 0) return;
    node.textContent = (decimals === 0 ? "0" : (0).toFixed(decimals)) + suffix;
    let controls: ReturnType<typeof animate> | undefined;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      controls = animate(0, value, {
        duration: 1.3,
        delay: 0.15,
        ease: [0.25, 1, 0.5, 1],
        onUpdate: (latest) => {
          node.textContent = (decimals === 0 ? grouped.format(Math.round(latest)) : latest.toFixed(decimals)) + suffix;
        },
        onComplete: () => { node.textContent = final; },
      });
    }, { threshold: 0.3 });
    io.observe(node);
    return () => {
      io.disconnect();
      controls?.stop();
      node.textContent = final;
    };
  }, [reduced, value, decimals, suffix, final]);

  return <span ref={ref} data-ticker={state} className={className}>{final}</span>;
}
