import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors/injected";
import { testnet } from "@/lib/testnet";

export const config = createConfig({
  chains: [testnet.chain],
  connectors: [injected()],
  transports: { [testnet.chain.id]: http(testnet.rpcUrl) },
  multiInjectedProviderDiscovery: false,
  ssr: true,
});
