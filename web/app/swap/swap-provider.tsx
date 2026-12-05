"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { WagmiProvider } from "wagmi";
import type { PoolFields } from "@/lib/checked-swap";
import { SwapForm } from "./swap-form";
import { config } from "./wagmi";

export function SwapProvider({ initialPool }: { initialPool: PoolFields }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <SwapForm initialPool={initialPool} />
      </QueryClientProvider>
    </WagmiProvider>
  );
}
