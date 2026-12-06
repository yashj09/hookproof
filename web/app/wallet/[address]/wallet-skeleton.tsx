"use client";

import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";

const steps = [
  "Read every token transfer to and from this wallet",
  "Find the transactions that swapped through a hooked pool",
  "Re-run each of those swaps without its hook, one block earlier",
];

export default function WalletScanning({ windowLabel }: { windowLabel: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col gap-5" role="status">
      <h1 className="flex items-center gap-3 text-3xl sm:text-4xl">
        <Spinner aria-hidden="true" className="size-6" /> Scanning the last {windowLabel}
      </h1>
      <p className="text-muted-foreground">
        <span className="measured text-foreground">{seconds}s</span> so far. A busy wallet or a longer window can take a minute.
      </p>
      <ol className="flex max-w-xl list-decimal flex-col gap-1 pl-5 text-ink-soft">
        {steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
    </div>
  );
}
