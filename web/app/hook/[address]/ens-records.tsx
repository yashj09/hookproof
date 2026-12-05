import type { Address } from "viem";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { sepoliaReader } from "@/lib/chain";
import { numberFormat } from "@/lib/format";

const universalResolverAddress = "0x24e1d8e068620b647ca097f961a61055f4f42d72";
const keys = [
  "hookproof.verdict", "hookproof.takeBps", "hookproof.flags", "hookproof.probeTx", "hookproof.baseBlock", "url",
] as const;

function verdictBlock(value: string | null) {
  if (!value) return null;
  try {
    const block = JSON.parse(value)?.baseBlock;
    return typeof block === "string" && /^[1-9][0-9]*$/.test(block) ? BigInt(block) : null;
  } catch {
    return null;
  }
}

export async function EnsRecords({ hook }: { hook: Address }) {
  const name = `${hook.toLowerCase()}.hookproof.eth`;
  const client = sepoliaReader();
  const resolved = await Promise.allSettled(keys.map((key) =>
    client.getEnsText({ name, key, universalResolverAddress }),
  ));
  const records = resolved.flatMap((record, index) =>
    record.status === "fulfilled" && record.value ? [{ key: keys[index], value: record.value }] : [],
  );
  const block = verdictBlock(records.find(({ key }) => key === "hookproof.verdict")?.value ?? null);
  const failed = resolved.some(({ status }) => status === "rejected");

  return (
    <Card>
      <CardHeader>
        <CardTitle><h2>Sepolia ENS records</h2></CardTitle>
        <CardDescription className="break-all font-mono">{name}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground">
          Hookproof’s Sepolia resolver verifies the gateway’s signature on CCIP-Read answers.
          {block !== null && (
            <> The verdict record reflects <a className="text-primary hover:underline" href={`https://basescan.org/block/${block}`}>Base block {numberFormat.format(block)}</a>.</>
          )}
        </p>
        {failed && records.length > 0 && <p role="status" className="text-muted-foreground">Some ENS records could not be read from Sepolia.</p>}
        {records.length === 0 ? (
          <p className="text-muted-foreground">{failed ? "ENS records are unavailable." : "No text records found for this hook."}</p>
        ) : (
          <dl className="divide-y">
            {records.map(({ key, value }) => (
              <div key={key} className="grid gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                <dt className="font-mono text-xs text-muted-foreground">{key}</dt>
                <dd className="break-all font-mono text-xs">
                  {key === "hookproof.verdict" ? (
                    <details>
                      <summary className="cursor-pointer text-primary">Show gateway verdict JSON</summary>
                      <pre className="mt-2 whitespace-pre-wrap">{value}</pre>
                    </details>
                  ) : value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
