import { NumberTicker } from "@/components/number-ticker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";

export function AgentStat({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 p-4 sm:p-6">
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd className="reading text-2xl font-medium wrap-anywhere sm:text-4xl">
        {typeof value === "number" ? <NumberTicker value={value} decimals={0} /> : value}
      </dd>
      {note && <dd className="measured text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

export function AgentEmpty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Empty className="border bg-card">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function AgentReadError({ subject }: { subject: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Couldn’t read {subject}</AlertTitle>
      <AlertDescription>Base Sepolia didn’t answer. Reload in a moment.</AlertDescription>
    </Alert>
  );
}
