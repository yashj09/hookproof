import { testnetLabel } from "@/components/demo-verdict";
import { Badge } from "@/components/ui/badge";
import { demoPool, demoPools } from "@/lib/testnet";
import { SwapProvider } from "./swap-provider";

export const metadata = { title: "Swap with a limit" };

export default async function SwapPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { pool } = await searchParams;
  const initial = demoPool(typeof pool === "string" ? pool : null) ?? demoPools[1];

  return (
    <div className="page flex flex-col gap-8 py-10 sm:py-16">
      <header data-reveal="" className="mx-auto flex max-w-xl flex-col items-center gap-4 text-center">
        <Badge variant="outline" size="lg">{testnetLabel}</Badge>
        <h1 className="display text-5xl sm:text-6xl">Swap with a limit</h1>
        <p className="text-lg text-pretty text-ink-soft">Set a max hook cost. Over it, the swap reverts.</p>
      </header>
      <SwapProvider key={initial.id} initialPool={initial.id} />
    </div>
  );
}
