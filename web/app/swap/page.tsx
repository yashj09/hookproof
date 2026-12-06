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
    <div className="page flex flex-col gap-8 py-10 sm:py-14">
      <header className="flex flex-col items-start gap-4">
        <Badge variant="outline">{testnetLabel}</Badge>
        <h1 className="text-4xl sm:text-5xl">Swap with a limit</h1>
        <p className="max-w-2xl text-lg text-pretty text-ink-soft">
          Set the most a hook may cost you. CheckedSwap re-runs your swap without the hook in the same transaction and reverts if you receive less than the limit allows.
        </p>
      </header>
      <SwapProvider key={initial.id} initialPool={initial.id} />
    </div>
  );
}
