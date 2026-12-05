import { Skeleton } from "@/components/ui/skeleton";

export default function WalletSkeleton() {
  return (
    <div className="mt-8 space-y-4" role="status">
      <span className="sr-only">Loading wallet swaps</span>
      <Skeleton className="h-5 w-72 max-w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
