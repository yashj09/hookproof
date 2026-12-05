import Link from "next/link";
import { ArrowRight, Layers3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { WalletForm } from "./wallet-form";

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
    </div>
  );
}
