"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export type FilterTab = { value: string; label: string; href: string; count: number };

// Deep-linked filters with one pill that slides to the active tab.
export function FilterTabs({ tabs, active }: { tabs: FilterTab[]; active: string }) {
  const reduced = useReducedMotion();
  return (
    <nav aria-label="Filter pools" className="flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-sunken p-1">
      {tabs.map(({ value, label, href, count }) => {
        const current = value === active;
        return (
          <Link key={value} href={href} scroll={false} aria-current={current ? "page" : undefined}
            className={cn(
              "relative flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
              current ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}>
            {current && (
              <motion.span layoutId="filter-pill" aria-hidden="true"
                transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 36 }}
                className="absolute inset-0 rounded-lg border border-rule-strong bg-card shadow-sm" />
            )}
            <span className="relative">{label}</span>
            <span className="measured relative text-xs text-muted-foreground">{count}</span>
          </Link>
        );
      })}
    </nav>
  );
}
