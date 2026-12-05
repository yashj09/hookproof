import Link from "next/link";
import { ArrowRight, Layers3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WalletForm } from "./wallet-form";

const steps = [
  {
    title: "Find hooks routers use",
    description: "The Hookproof agent probes hooks in Base pools where routers already send other people’s swaps.",
  },
  {
    title: "Measure the difference",
    description: "One Base transaction compares the hook’s swap with an exact hookless re-run from the same pool state.",
  },
  {
    title: "Check swaps and set a limit",
    description: "Anyone can look up their own swaps above or use CheckedSwap to set a take limit on a new swap.",
  },
];

export default function Home() {
  return (
    <div className="relative isolate">
      <div className="hero-grid pointer-events-none absolute inset-x-0 top-0 -z-10 h-[30rem]" aria-hidden="true" />
      <section className="mx-auto max-w-6xl px-5 py-18 sm:px-8 sm:py-26">
        <Badge variant="secondary" className="mb-6 gap-1.5 text-muted-foreground">
          <Layers3 aria-hidden="true" /> Base mainnet
        </Badge>
        <h1 className="max-w-3xl text-5xl font-semibold tracking-tight sm:text-7xl">Were you hooked?</h1>
        <p className="mt-5 max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
          Uniswap v4 hooks can change what a swap pays. Hookproof measures it on-chain.
        </p>
        <Card className="mt-9 max-w-2xl py-5 shadow-sm">
          <CardContent><WalletForm /></CardContent>
        </Card>
        <Link href="/hooks" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          Explore the hook leaderboard <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
      <section aria-labelledby="how-it-works" className="mx-auto max-w-6xl px-5 pb-16 sm:px-8">
        <h2 id="how-it-works" className="text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-3">
          {steps.map(({ title, description }) => (
            <li key={title}>
              <Card className="h-full">
                <CardHeader><CardTitle><h3>{title}</h3></CardTitle></CardHeader>
                <CardContent className="leading-relaxed text-muted-foreground">{description}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
        <Link href="/hooks" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">
          View hooks and probe results <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
