import { poolFields, type PoolFields } from "@/lib/checked-swap";
import { SwapProvider } from "./swap-provider";

export const metadata = { title: "Checked swap" };

export default async function SwapPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initialPool = Object.fromEntries(poolFields.map((field) => [
    field, typeof params[field] === "string" ? params[field] : field === "hooks" ? "0x0000000000000000000000000000000000000000" : "",
  ])) as PoolFields;

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <h1 className="text-4xl font-semibold tracking-tight">Swap with a take limit</h1>
      <p className="mt-3 text-sm text-muted-foreground sm:text-base">
        Swap on Base and cap how far your output can fall below an exact hookless re-run.
      </p>
      <SwapProvider key={JSON.stringify(initialPool)} initialPool={initialPool} />
    </div>
  );
}
