import { Skeleton } from "@/components/ui/skeleton";

export default function WalletSkeleton({ windowLabel }: { windowLabel: string }) {
  return (
    <div className="mt-8 flex flex-col gap-4" role="status">
      <p className="text-sm text-muted-foreground">Scanning the last {windowLabel} of Base transfers and checking swap receipts…</p>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
