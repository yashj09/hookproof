import type { Address } from "viem";
import { CopyHex } from "@/components/copy-hex";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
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
        <CardDescription className="wrap-anywhere font-mono">{name}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-muted-foreground">
          Hookproof’s Sepolia resolver verifies the gateway’s signature on CCIP-Read answers.
          {block !== null && (
            <> The verdict record reflects <a className="text-primary underline underline-offset-3" href={`https://basescan.org/block/${block}`}>Base block {numberFormat.format(block)}</a>.</>
          )}
        </p>
        {failed && (
          <Alert variant="destructive">
            <AlertTitle>{records.length > 0 ? "Some ENS records are unavailable" : "ENS records are unavailable"}</AlertTitle>
            <AlertDescription>Couldn’t resolve all text records from Sepolia.</AlertDescription>
          </Alert>
        )}
        {records.length > 0 ? (
          <dl className="divide-y">
            {records.map(({ key, value }) => (
              <div key={key} className="grid gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                <dt className="font-mono text-xs text-muted-foreground">{key}</dt>
                <dd className="min-w-0 font-mono text-xs wrap-anywhere">
                  {key === "hookproof.verdict" ? (
                    <Accordion type="single" collapsible>
                      <AccordionItem value="verdict">
                        <AccordionTrigger>Gateway verdict JSON</AccordionTrigger>
                        <AccordionContent><pre className="whitespace-pre-wrap wrap-anywhere">{value}</pre></AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  ) : key === "hookproof.probeTx" && /^0x[\da-f]{64}$/i.test(value) ? (
                    <CopyHex label="probe transaction" value={value} href={`https://basescan.org/tx/${value}`} />
                  ) : value}
                </dd>
              </div>
            ))}
          </dl>
        ) : !failed && (
          <Empty><EmptyHeader><EmptyTitle>No text records found for this hook</EmptyTitle></EmptyHeader></Empty>
        )}
      </CardContent>
    </Card>
  );
}
