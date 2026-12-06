"use client";

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";

// Counts up to a measured figure when the page opens. The server renders the final value,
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
  const final = value.toFixed(decimals) + suffix;

  useEffect(() => {
    const node = ref.current;
    setState("done");
    if (!node || reduced || value === 0) return;
    // Only figures on screen at load count up; the rest are simply there when scrolled to.
    const { top, bottom } = node.getBoundingClientRect();
    if (bottom < 0 || top > window.innerHeight) return;
    const controls = animate(0, value, {
      duration: 1.1,
      ease: [0.25, 1, 0.5, 1],
      onUpdate: (latest) => { node.textContent = latest.toFixed(decimals) + suffix; },
      onComplete: () => { node.textContent = final; },
    });
    return () => controls.stop();
  }, [reduced, value, decimals, suffix, final]);

  return <span ref={ref} data-ticker={state} className={className}>{final}</span>;
}
