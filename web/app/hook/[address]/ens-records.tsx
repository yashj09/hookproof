import type { Address } from "viem";
import { sepoliaReader } from "@/lib/chain";

const universalResolverAddress = "0x24e1d8e068620b647ca097f961a61055f4f42d72";
const keys = [
  "hookproof.verdict", "hookproof.takeBps", "hookproof.flags", "hookproof.probeTx", "hookproof.baseBlock", "url",
] as const;

// ENS text records for the demo hooks, resolved on Sepolia. Renders nothing until the name answers.
export async function EnsRecords({ hook }: { hook: Address }) {
  const name = `${hook.toLowerCase()}.hookproof.eth`;
  const client = sepoliaReader();
  const resolved = await Promise.allSettled(keys.map((key) =>
    client.getEnsText({ name, key, universalResolverAddress }),
  ));
  const records = resolved.flatMap((record, index) =>
    record.status === "fulfilled" && record.value ? [{ key: keys[index], value: record.value }] : [],
  );
  if (records.length === 0) return null;

  return (
    <section aria-labelledby="ens-records" data-reveal="" className="flex max-w-3xl flex-col gap-3">
      <h2 id="ens-records" className="text-2xl font-semibold">The same verdict, as ENS records</h2>
      <p className="text-sm text-muted-foreground">
        <span className="measured text-foreground wrap-anywhere">{name}</span> on Sepolia, via a signed CCIP-Read gateway.
      </p>
      <dl className="divide-y rounded-2xl border bg-card px-4 sm:px-5">
        {records.map(({ key, value }) => (
          <div key={key} className="grid gap-1 py-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <dt className="measured text-sm text-muted-foreground">{key}</dt>
            <dd className="measured min-w-0 text-sm wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
